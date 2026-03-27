export function createLogger(level = "info") {
  const levels = ["debug", "info", "warn", "error"];
  const minIndex = levels.indexOf(level) >= 0 ? levels.indexOf(level) : 1;

  function log(kind, message, meta) {
    if (levels.indexOf(kind) < minIndex) {
      return;
    }

    const line = {
      time: new Date().toISOString(),
      level: kind,
      message,
      ...(meta ? { meta } : {})
    };

    const printer = kind === "error" ? console.error : console.log;
    printer(JSON.stringify(line));
  }

  return {
    debug: (message, meta) => log("debug", message, meta),
    info: (message, meta) => log("info", message, meta),
    warn: (message, meta) => log("warn", message, meta),
    error: (message, meta) => log("error", message, meta)
  };
}
