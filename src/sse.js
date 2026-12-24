/** Dead-simple Server-Sent Events hub. One channel, everybody gets everything. */
export function createHub() {
  const clients = new Set();
  let rev = 0;

  function send(res, event, data) {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      clients.delete(res);
    }
  }

  return {
    get rev() { return rev; },
    get size() { return clients.size; },

    add(res) {
      clients.add(res);
      return () => clients.delete(res);
    },

    /** Push the whole state. Small trip, small payload, no reconciliation bugs. */
    broadcast(state) {
      rev++;
      const payload = { ...state, rev };
      for (const res of clients) send(res, 'state', payload);
      return rev;
    },

    heartbeat() {
      for (const res of clients) {
        try { res.write(': ping\n\n'); } catch { clients.delete(res); }
      }
    },

    send,
  };
}
