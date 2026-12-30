import {
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  serverTimestamp,
  set,
  type Unsubscribe,
} from 'firebase/database';
import { hasRtdbConfig, rtdb } from './firebase';

let activeConnectionKey: string | null = null;
let activePresenceUid: string | null = null;
let connectionUnsub: Unsubscribe | null = null;

function createCleanupNoop(): () => void {
  return () => undefined;
}

/**
 * Tracks multi-tab presence under /presence/{uid}/connections/{connectionId}
 * using RTDB onDisconnect() to automatically transition offline.
 */
export function startPresenceTracking(uid: string, options?: { isAdmin?: boolean; displayName?: string }): () => void {
  if (!hasRtdbConfig || !rtdb || !uid) return createCleanupNoop();

  stopPresenceTracking();
  activePresenceUid = uid;

  const connectedRef = ref(rtdb, '.info/connected');
  const connectionsRef = ref(rtdb, `presence/${uid}/connections`);
  const userStateRef = ref(rtdb, `presence/${uid}/state`);
  const lastSeenRef = ref(rtdb, `presence/${uid}/lastSeen`);
  const agentRef = options?.isAdmin ? ref(rtdb, `liveSupport/agents/${uid}`) : null;
  const globalStatusRef = options?.isAdmin ? ref(rtdb, 'liveSupport/status') : null;

  connectionUnsub = onValue(connectedRef, (snap) => {
    if (snap.val() !== true || !rtdb) return;

    const conRef = push(connectionsRef);
    activeConnectionKey = conRef.key;

    onDisconnect(conRef).remove();
    onDisconnect(userStateRef).set('offline');
    onDisconnect(lastSeenRef).set(serverTimestamp());

    set(conRef, true).catch(() => undefined);
    set(userStateRef, 'online').catch(() => undefined);
    set(lastSeenRef, serverTimestamp()).catch(() => undefined);

    if (agentRef) {
      onDisconnect(agentRef).set({
        online: false,
        lastSeen: serverTimestamp(),
      });
      set(agentRef, {
        online: true,
        displayName: options?.displayName || 'Consultor A.PANZO',
        lastSeen: serverTimestamp(),
      }).catch(() => undefined);
    }

    if (globalStatusRef) {
      onDisconnect(globalStatusRef).set({
        agentsOnline: false,
        updatedAt: serverTimestamp(),
      });
      set(globalStatusRef, {
        agentsOnline: true,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
  });

  return () => stopPresenceTracking();
}

export async function stopPresenceTracking(): Promise<void> {
  if (connectionUnsub) {
    connectionUnsub();
    connectionUnsub = null;
  }
  if (hasRtdbConfig && rtdb && activePresenceUid) {
    const uid = activePresenceUid;
    const key = activeConnectionKey;
    activePresenceUid = null;
    activeConnectionKey = null;
    try {
      if (key) {
        await remove(ref(rtdb, `presence/${uid}/connections/${key}`));
      }
      await set(ref(rtdb, `presence/${uid}/state`), 'offline');
      await set(ref(rtdb, `presence/${uid}/lastSeen`), serverTimestamp());
    } catch {
      // Ignore cleanup errors on logout/offline
    }
  }
}

export function setTypingIndicator(conversationId: string, uid: string, isTyping: boolean): void {
  if (!hasRtdbConfig || !rtdb || !conversationId || !uid) return;
  const typingRef = ref(rtdb, `typing/${conversationId}/${uid}`);
  if (isTyping) {
    onDisconnect(typingRef).remove();
    set(typingRef, { typing: true, updatedAt: serverTimestamp() }).catch(() => undefined);
  } else {
    remove(typingRef).catch(() => undefined);
  }
}

export function subscribeToTyping(
  conversationId: string,
  currentUid: string,
  callback: (otherUserTyping: boolean) => void
): () => void {
  if (!hasRtdbConfig || !rtdb || !conversationId) {
    callback(false);
    return createCleanupNoop();
  }
  const typingRef = ref(rtdb, `typing/${conversationId}`);
  return onValue(
    typingRef,
    (snap) => {
      const val = snap.val() as Record<string, { typing?: boolean; updatedAt?: number }> | null;
      if (!val) {
        callback(false);
        return;
      }
      const now = Date.now();
      const someoneElseTyping = Object.entries(val).some(
        ([uid, data]) =>
          uid !== currentUid &&
          data?.typing === true &&
          (!data.updatedAt || now - data.updatedAt < 12000)
      );
      callback(someoneElseTyping);
    },
    () => callback(false)
  );
}

export function subscribeToSupportOnlineStatus(callback: (isOnline: boolean) => void): () => void {
  if (!hasRtdbConfig || !rtdb) {
    callback(false);
    return createCleanupNoop();
  }
  const statusRef = ref(rtdb, 'liveSupport/status/agentsOnline');
  return onValue(
    statusRef,
    (snap) => {
      callback(snap.val() === true);
    },
    () => callback(false)
  );
}

export function enqueueLiveSupport(uid: string, conversationId: string, topic?: string): void {
  if (!hasRtdbConfig || !rtdb || !uid) return;
  const qRef = ref(rtdb, `liveSupport/queue/${uid}`);
  onDisconnect(qRef).remove();
  set(qRef, {
    conversationId,
    topic: topic || 'Atendimento geral',
    createdAt: serverTimestamp(),
  }).catch(() => undefined);
}
