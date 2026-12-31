// Injected exclusively into the local Android worker WebView.
const pipe = globalThis.cmsNative;
export const background = !!pipe;
const pending = new Map();
let next = 0;
if (pipe)
  pipe.onmessage = ({ data }) => {
    const { id, error, result } = JSON.parse(data),
      fn = pending.get(id);
    pending.delete(id);
    if (fn) error ? fn.reject(new Error(error)) : fn.resolve(result);
  };
export function rpc(method, args = {}) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject });
    pipe.postMessage(JSON.stringify({ id, method, args }));
  });
}
export function workerPlugin(methods) {
  return Object.fromEntries(methods.map((method) => [method, (args) => rpc(method, args)]));
}
export const workerSaf = workerPlugin([
  'listFiles',
  'requestMediaReadPermissions',
  'requestMediaLocationPermission',
  'beginReadFile',
  'readFileChunk',
  'finishReadFile',
  'deleteUri',
]);
if (background) globalThis.CloudMediaSaverSAF = workerSaf;
