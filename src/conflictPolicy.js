// Uma instância por execução, compartilhada entre as pastas do lote.
export function createConflictPolicy(ask) {
  let remembered = null;
  return async (path, remote) => {
    if (remembered && (remembered !== 'replace' || remote.eTag)) return remembered;
    const { action, applyAll } = await ask(path, remote);
    if (!['keep', 'copy', 'replace'].includes(action)) return 'cancel';
    if (action === 'replace' && !remote.eTag) return 'cancel';
    if (applyAll) remembered = action;
    return action;
  };
}
