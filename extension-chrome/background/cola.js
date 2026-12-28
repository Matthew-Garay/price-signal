// Price Signal · background/cola.js
// Cola de tareas: una a la vez, en orden. Así dos mensajes del popup o una alarma no leen y escriben la lista de
// productos al mismo tiempo. Si una tarea falla, la cola sigue con la siguiente.

export function crearCola() {
  let ultima = Promise.resolve();
  return function encolar(tarea) {
    const resultado = ultima.then(() => tarea());
    ultima = resultado.catch(() => {});
    return resultado;
  };
}

// Cola compartida por todo el service worker.
export const encolar = crearCola();

export function pausa(ms) {
  return new Promise((resolver) => setTimeout(resolver, ms));
}
