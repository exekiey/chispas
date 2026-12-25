(function (global) {
  const DATA = {
    zipf: global.ChispasZipf || {},
  };
  const DEFAULT_CATEGORY = "colores";

  function normalize(text) {
    return text
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "");
  }

  const hierarchy = global.ChispasCategoryHierarchy || {};
  const categories = new Map(
    Object.entries(hierarchy).map(([name, microcategories]) => [
      name,
      {
        words: [...microcategories],
        anchors: [...microcategories],
      },
    ]),
  );

  function listCategories() {
    return [...categories.keys()].sort();
  }

  function getCategory(name) {
    return categories.get(name) || null;
  }

  const frequency = global.ChispasFrequencyModel.create({
    data: DATA,
    getCategory,
    normalize,
  });

  function getInfo(name) {
    const category = getCategory(name);
    if (!category) throw new Error(`Categoría desconocida: ${name}`);

    return {
      name,
      words: category.words.length,
      subcategoryCount: category.words.length,
      anchorCount: frequency.getAnchorCount(name),
    };
  }

  global.ChispasModel = Object.freeze({
    defaultCategory: DEFAULT_CATEGORY,
    listCategories,
    getInfo,
    measure: frequency.measure,
  });
})(window);