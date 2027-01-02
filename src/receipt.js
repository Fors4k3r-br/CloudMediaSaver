import { sha1 } from '@noble/hashes/legacy';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex } from '@noble/hashes/utils';

export const originalSha1 = bytes => bytesToHex(sha1(bytes));

export function hasProof(record, item, rule) {
  if (!record || !item || item.deleted || record.id !== item.id || (record.kept && record.kept !== rule))
    return false;
  if (record.size != null && item.size !== record.size) return false;
  if (record.tag && record.tag === item.eTag) return true;
  if (record.content && record.content === item.cTag) return true;
  const hashes = item.file?.hashes;
  return !!(
    (record.sha256 && record.sha256 === hashes?.sha256Hash?.toLowerCase()) ||
    (record.sha1 && record.sha1 === hashes?.sha1Hash?.toLowerCase())
  );
}

export function receipt(item, kept) {
  return {
    id: item.id,
    tag: item.eTag,
    content: item.cTag,
    size: item.size,
    kept,
    sha1: item.file?.hashes?.sha1Hash?.toLowerCase(),
    sha256: item.file?.hashes?.sha256Hash?.toLowerCase(),
  };
}

// Compare the actual output, including repaired MP4 headers, in bounded chunks.
export async function identical(blob, item, checkpoint) {
  const hashes = item.file?.hashes;
  if (blob.size !== item.size || !hashes) return false;
  const expected = hashes.sha256Hash || hashes.sha1Hash;
  if (!expected) return false;
  const hash = (hashes.sha256Hash ? sha256 : sha1).create();
  for (let start = 0; start < blob.size; start += 2097152) {
    await checkpoint();
    const chunk = await blob.slice(start, Math.min(blob.size, start + 2097152));
    hash.update(new Uint8Array(await chunk.arrayBuffer()));
  }
  return bytesToHex(hash.digest()) === expected.toLowerCase();
}

export async function stageJobs(journal, account, jobs, inspectOnly = false) {
  for (let i = 0; i < jobs.length; i += 128) {
    const batch = jobs.slice(i, i + 128);
    const { rows } = await journal.stage({
      account,
      inspectOnly,
      keys: batch.map((j) => j.signature),
      cached: batch.map((j) => !!j.cached),
    });
    batch.forEach((j, n) => {
      j.resume = rows[n].resume === true;
      if (rows[n].upload) j.upload = JSON.parse(rows[n].upload);
      if (rows[n].receipt) j.record = JSON.parse(rows[n].receipt);
    });
  }
  return jobs.sort((a, b) => Number(b.resume) - Number(a.resume));
}

export function uploadDigest() {
  let s1 = sha1.create(),
    s2 = sha256.create();
  return {
    reset() {
      s1 = sha1.create();
      s2 = sha256.create();
    },
    snapshot() {
      return bytesToHex(s2.clone().digest());
    },
    snapshotSha1() {
      return bytesToHex(s1.clone().digest());
    },
    async add(chunk) {
      const bytes = new Uint8Array(await chunk.arrayBuffer());
      s1.update(bytes);
      s2.update(bytes);
    },
    check(hashes) {
      if (hashes?.sha256Hash) return bytesToHex(s2.digest()) === hashes.sha256Hash.toLowerCase();
      if (hashes?.sha1Hash) return bytesToHex(s1.digest()) === hashes.sha1Hash.toLowerCase();
      return null;
    },
  };
}
