import type { WsClientMessage, WsServerMessage } from '@transcriptor/shared';

export class TranscriptionWsClient {
  private ws: WebSocket | null = null;

  connect(handlers: {
    onMessage: (msg: WsServerMessage) => void;
    onClose?: () => void;
    onError?: (err: string) => void;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/transcripcion`;
      const socket = new WebSocket(url);
      socket.binaryType = 'arraybuffer';

      let settled = false;

      socket.addEventListener('open', () => {
        this.ws = socket;
        settled = true;
        resolve();
      });

      socket.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
          try {
            const parsed = JSON.parse(event.data) as WsServerMessage;
            handlers.onMessage(parsed);
          } catch {
            // Ignorar mensajes malformados
          }
        }
      });

      socket.addEventListener('error', () => {
        const message = 'No se pudo mantener la conexión WebSocket con el servidor local.';
        if (!settled) {
          settled = true;
          reject(new Error(message));
        } else {
          handlers.onError?.(message);
        }
      });

      socket.addEventListener('close', () => {
        this.ws = null;
        handlers.onClose?.();
      });
    });
  }

  sendControl(message: WsClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  sendPcmChunk(pcm16Buffer: ArrayBuffer): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(pcm16Buffer);
    }
  }

  close(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
