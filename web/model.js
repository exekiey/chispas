(function (global) {
  function normalize(text) {
    return String(text)
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLocaleLowerCase("es")
      .trim()
      .replace(/\s+/g, " ");
  }

  async function loadColors() {
    const response = await fetch("/api/colors", {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`No se pudo cargar la base de colores (HTTP ${response.status}).`);
    }

    const data = await response.json();
    if (data.topic !== "colores" || !Array.isArray(data.colors)) {
      throw new Error("La respuesta de la base de datos tiene un formato inválido.");
    }

    for (const color of data.colors) {
      if (
        typeof color.name !== "string" ||
        typeof color.score !== "number" ||
        !Number.isFinite(color.score) ||
        color.score < 0 ||
        color.score > 1
      ) {
        throw new Error("La base contiene una instancia de color inválida.");
      }
    }

    return data;
  }

  function evaluateAnswer(answer, colors) {
    const submittedAnswer = String(answer || "").trim().replace(/\s+/g, " ");
    if (!submittedAnswer) throw new Error("Escribe una respuesta para evaluarla.");

    const normalizedAnswer = normalize(submittedAnswer);
    const match = colors.find((color) => normalize(color.name) === normalizedAnswer);
    if (!match) {
      return {
        answer: submittedAnswer,
        color: "",
        found: false,
        score: 0,
        populationSize: colors.length,
      };
    }

    return {
      answer: submittedAnswer,
      color: match.name,
      found: true,
      score: (colors.filter((color) => color.score >= match.score).length / colors.length) * 100,
      populationSize: colors.length,
    };
  }

  global.ChispasModel = Object.freeze({ evaluateAnswer, loadColors });
})(window);
