const MAXIMA_CONCURRENCIA_GLOBAL = 4;

let operacionesActivas = 0;
const cola = [];

function liberarOperacion() {
  const siguiente = cola.shift();
  if (siguiente) {
    siguiente();
  } else {
    operacionesActivas -= 1;
  }
}

function ejecutarConLimite(operacion) {
  return new Promise((resolver, rechazar) => {
    const iniciar = () => {
      Promise.resolve()
        .then(operacion)
        .then(resolver, rechazar)
        .finally(liberarOperacion);
    };

    if (operacionesActivas < MAXIMA_CONCURRENCIA_GLOBAL) {
      operacionesActivas += 1;
      iniciar();
    } else {
      cola.push(iniciar);
    }
  });
}

module.exports = {
  ejecutarConLimite: ejecutarConLimite,
};