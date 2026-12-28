(function (global) {
  const form = document.getElementById("form");
  const input = document.getElementById("input");
  const button = form.querySelector("button");
  const info = document.getElementById("info");
  const result = document.getElementById("resultado");
  const answer = document.getElementById("palabra");
  const score = document.getElementById("frecuencia-contexto");
  const detail = document.getElementById("detalle");
  const error = document.getElementById("error");

  function renderInfo(topic, count) {
    info.textContent = `${count} respuestas disponibles en la base de ${topic}.`;
  }

  function renderResult(data) {
    answer.textContent = data.answer;
    score.textContent = `${new Intl.NumberFormat("es", {
      maximumFractionDigits: 2,
    }).format(data.score)} / 100`;
    detail.textContent = data.found
      ? `${data.color} comparado con ${data.populationSize} colores. Menos frecuencia temática da más puntos.`
      : `“${data.answer}” no aparece en la base de colores.`;
    result.classList.toggle("not-found", !data.found);
    result.hidden = false;
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  function clearMessages() {
    error.hidden = true;
    result.hidden = true;
  }

  function bind(onSubmit) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      onSubmit(input.value);
    });
  }

  function setBusy(busy) {
    button.disabled = busy;
    input.disabled = busy;
    button.textContent = busy ? "Evaluando…" : "Evaluar";
  }

  global.ChispasView = Object.freeze({
    renderInfo,
    renderResult,
    showError,
    clearMessages,
    bind,
    setBusy,
  });
})(window);
