'use strict';
// Stand-in for Supabase Realtime. Offline there is one admin on one PC, so
// there are no live changes from other people to push. This answers the join
// and heartbeat messages so screens that "subscribe" work without errors.
const { WebSocketServer } = require('ws');

function createRealtime() {
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (socket) => {
    socket.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
      const isArray = Array.isArray(msg);
      const [joinRef, ref, topic, event, payload] = isArray ? msg : [msg.join_ref, msg.ref, msg.topic, msg.event, msg.payload];
      if (!ref) return;
      let response = {};
      if (event === 'phx_join') {
        const changes = payload?.config?.postgres_changes || [];
        response = { postgres_changes: changes.map((c, i) => ({ ...c, id: i + 1 })) };
      } else if (event === 'phx_leave' || event === 'access_token' || event === 'heartbeat') {
        response = {};
      } else {
        return;
      }
      const reply = { status: 'ok', response };
      socket.send(JSON.stringify(isArray
        ? [joinRef ?? null, ref, topic, 'phx_reply', reply]
        : { topic, event: 'phx_reply', payload: reply, ref, join_ref: joinRef }));
      if (event === 'phx_join') {
        const state = { topic, event: 'presence_state', payload: {}, ref: null, join_ref: joinRef };
        socket.send(JSON.stringify(isArray ? [joinRef ?? null, null, topic, 'presence_state', {}] : state));
      }
    });
  });

  function handleUpgrade(req, socket, head) {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  }

  return { handleUpgrade, close: () => wss.close() };
}

module.exports = { createRealtime };
