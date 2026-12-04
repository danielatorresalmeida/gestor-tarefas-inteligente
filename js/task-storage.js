// Storage contract for the existing browser-local academic application.
// A damaged record is never replaced with an empty list automatically.
const taskStorage = (() => {
  function validTask(task) {
    return task !== null && typeof task === "object" &&
      Number.isSafeInteger(task.id) && task.id > 0 &&
      typeof task.titulo === "string" && task.titulo.trim() !== "" &&
      typeof task.concluida === "boolean" &&
      (task.data === "" || (typeof task.data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.data))) &&
      (task.criadaEm === undefined || typeof task.criadaEm === "string");
  }

  function load(storage) {
    try {
      const raw = storage.getItem("tarefas");
      if (raw === null) return { ok: true, tasks: [] };
      const tasks = JSON.parse(raw);
      if (!Array.isArray(tasks) || !tasks.every(validTask) ||
          new Set(tasks.map(task => task.id)).size !== tasks.length)
        return { ok: false, tasks: [], reason: "invalid-data" };
      return { ok: true, tasks };
    } catch {
      return { ok: false, tasks: [], reason: "storage-unavailable-or-invalid" };
    }
  }

  function save(storage, tasks) {
    try {
      // Recheck stored data to avoid overwriting corrupt/unreadable content.
      if (!load(storage).ok || !Array.isArray(tasks) || !tasks.every(validTask) ||
          new Set(tasks.map(task => task.id)).size !== tasks.length) return false;
      storage.setItem("tarefas", JSON.stringify(tasks));
      return true;
    } catch {
      return false;
    }
  }

  return Object.freeze({ load, save });
})();
