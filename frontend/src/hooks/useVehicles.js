import { useEffect, useRef, useState } from "react";

/**
 * Opens a WebSocket to the backend and keeps vehicles + service alerts up to date.
 * `updatedAt` is when the backend last received fresh vehicle data (epoch ms).
 */
export function useVehicles() {
  const [vehicles, setVehicles] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [connected, setConnected] = useState(false);
  const [live, setLive] = useState(false);
  const socketRef = useRef(null);

  useEffect(() => {
    let closed = false;
    let retryTimer;

    function connect() {
      const proto = window.location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${proto}://${window.location.host}/ws/vehicles`);
      socketRef.current = socket;

      socket.onopen = () => setConnected(true);
      socket.onclose = () => {
        setConnected(false);
        if (!closed) retryTimer = setTimeout(connect, 2000);
      };
      socket.onerror = () => socket.close();
      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "vehicles") {
            setVehicles(msg.data);
            setUpdatedAt(msg.updatedAt ?? Date.now());
          } else if (msg.type === "alerts") {
            setAlerts(msg.data ?? []);
          }
        } catch {
          // ignore malformed frame
        }
      };
    }

    connect();

    // Grab /api/vehicles once up front so the `live` flag is known before the first frame lands.
    fetch("/api/vehicles")
      .then((r) => r.json())
      .then((d) => setLive(Boolean(d.live)))
      .catch(() => {});

    return () => {
      closed = true;
      clearTimeout(retryTimer);
      socketRef.current?.close();
    };
  }, []);

  return { vehicles, alerts, updatedAt, connected, live };
}
