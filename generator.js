/* generator.js — provided starter log source
 * Exposes window.LogGenerator with:
 *   - createInitialLogs(count)  → array of { id, ts, level, msg }
 *   - startStream(onBatch, opts) → { pause(), resume(), stop() }
 */
(function () {
  const LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];
  const SERVICES = ['auth', 'api', 'db', 'cache', 'worker', 'scheduler', 'gateway'];
  const VERBS = ['connected', 'timeout', 'retried', 'failed', 'succeeded', 'flushed', 'evicted'];
  const NOUNS = ['session', 'token', 'query', 'job', 'shard', 'socket', 'payload'];

  function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
  function pick(arr) { return arr[randInt(0, arr.length - 1)]; }

  let nextId = 1;

  function makeLog(ts) {
    const level = pick(LEVELS);
    const service = pick(SERVICES);
    const verb = pick(VERBS);
    const noun = pick(NOUNS);
    const id = nextId++;
    return {
      id,
      ts: ts || Date.now(),
      level,
      msg: `${service}: ${noun} ${verb} (id=${id})`,
    };
  }

  /** 50,000 initial logs, timestamps spread over the past hour */
  function createInitialLogs(count = 50000) {
    const out = new Array(count);
    const now = Date.now();
    const span = 60 * 60 * 1000; // 1 hour
    for (let i = 0; i < count; i++) {
      const ts = now - span + Math.floor((span / count) * i);
      out[i] = makeLog(ts);
    }
    return out;
  }

  /**
   * Stream 25 logs/sec. Calls onBatch(batchArray) each tick.
   * Returns handle with pause() / resume() / stop().
   */
  function startStream(onBatch, opts = {}) {
    const ratePerSec = opts.ratePerSec || 25;
    const intervalMs = Math.round(1000 / ratePerSec);
    let timer = null;
    let running = true;

    function tick() {
      if (!running) return;
      const batch = new Array(ratePerSec);
      const now = Date.now();
      for (let i = 0; i < ratePerSec; i++) batch[i] = makeLog(now + i);
      onBatch(batch);
      timer = setTimeout(tick, intervalMs);
    }

    timer = setTimeout(tick, intervalMs);

    return {
      pause()  { running = false; },
      resume() { if (!running) { running = true; timer = setTimeout(tick, intervalMs); } },
      stop()   { running = false; clearTimeout(timer); },
    };
  }

  window.LogGenerator = { createInitialLogs, startStream };
})();