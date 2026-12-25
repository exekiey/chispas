(function (global) {
  const form = document.getElementById("form");
  const input = document.getElementById("input");
  const button = form.querySelector("button");
  const select = document.getElementById("categoria");
  const info = document.getElementById("info");
  const result = document.getElementById("resultado");
  const error = document.getElementById("error");

  function renderCategories(categories, selected) {
    select.replaceChildren(...categories.map((category) => {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = category;
      option.selected = category === selected;
      return option;
    }));
  }

  function renderInfo(data) {
    const quantity = data.subcategoryCount
      ? `${data.subcategoryCount} subcategorías`
      : `${data.words} palabras`;
    info.textContent =
      `Categoría '${data.name}' · ${quantity} · ` +
      `muestra aleatoria de ${data.anchorCount} términos · consulta directa a Wikipedia`;
  }

  function renderResult(data) {
    document.getElementById("palabra").textContent = data.word;
    document.getElementById("frecuencia-contexto").textContent =
      `Frecuencia temática: ${data.score}/100`;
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

  function bind(onCategoryChange, onSubmit) {
    select.addEventListener("change", () => {
      clearMessages();
      onCategoryChange(select.value);
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      clearMessages();
      onSubmit(input.value.trim(), select.value);
    });
  }

  function setBusy(busy) {
    button.disabled = busy;
    button.textContent = busy ? "Consultando Wikipedia..." : "Medir";
  }

  global.ChispasView = Object.freeze({
    renderCategories,
    renderInfo,
    renderResult,
    showError,
    clearMessages,
    bind,
    setBusy,
  });
})(window);