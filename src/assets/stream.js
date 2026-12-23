'use strict';
// SSE delivers blocks immediately, but the graph endpoint owns the parent relationships.
function blockStream(consume, notify) {
  let source = null,
    active = false,
    timer,
    backoff = 2600,
    last = 0;
  function disconnect() {
    clearTimeout(timer);
    if (source) {
      source.close();
      source = null;
    }
  }
  function retry() {
    disconnect();
    notify(false);
    if (active && !document.hidden) timer = setTimeout(connect, backoff);
    backoff = Math.min(30000, backoff * 1.6);
  }
  function connect() {
    disconnect();
    if (!active || document.hidden || !window.EventSource) return;
    last = 0;
    const channel = (source = new EventSource(app + '/api/v1/events'));
    timer = setTimeout(retry, 14000);
    channel.addEventListener('live', (e) => {
      if (source !== channel || !active) return;
      let payload;
      try {
        payload = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!Array.isArray(payload.blocks) || !Array.isArray(payload.txs)) return;
      const blocks = payload.blocks.filter(
        (b) =>
          /^[a-f0-9]{64}$/i.test(b.hash) &&
          Number.isSafeInteger(b.daa_score) &&
          Number.isFinite(b.timestamp_ms),
      );
      if (!blocks.length) return;
      clearTimeout(timer);
      timer = setTimeout(retry, 12000);
      backoff = 2600;
      last = Date.now();
      notify(true);
      consume(blocks, payload.txs);
    });
    channel.onerror = () => {
      if (channel === source) retry();
    };
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      disconnect();
      notify(false);
    } else if (active) connect();
  });
  return {
    enable(value) {
      if (value === active) return;
      active = value;
      if (value) connect();
      else {
        disconnect();
        notify(false);
      }
    },
    fresh() {
      return !!source && Date.now() - last < 12000;
    },
  };
}
