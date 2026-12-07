/**
 * AISStream client adapter. Never embed an aisstream.io API key in browser code.
 * Configure an authenticated server-side WebSocket relay and pass its URL here.
 */
export function connectAISRelay(relayUrl,handlers={}) {
  if(!relayUrl)throw new Error("A server-side AIS relay URL is required.");
  const socket=new WebSocket(relayUrl);
  socket.addEventListener("open",()=>handlers.onOpen?.());
  socket.addEventListener("message",event=>{try{handlers.onMessage?.(JSON.parse(event.data));}catch(error){handlers.onError?.(error);}});
  socket.addEventListener("error",event=>handlers.onError?.(event));
  socket.addEventListener("close",event=>handlers.onClose?.(event));
  return {socket,close:()=>socket.close()};
}