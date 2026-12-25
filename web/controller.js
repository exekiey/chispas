(function (model, view) {
  function updateInfo(category) {
    try {
      view.renderInfo(model.getInfo(category));
    } catch (error) {
      view.showError(error.message);
    }
  }

  async function measure(input, category) {
    if (!input) return;

    view.setBusy(true);
    try {
      const result = await model.measure(input, category);
      view.renderResult(result);
    } catch (error) {
      view.showError(error.message);
    } finally {
      view.setBusy(false);
    }
  }

  function start() {
    const categories = model.listCategories();
    view.renderCategories(categories, model.defaultCategory);
    view.bind(updateInfo, measure);
    updateInfo(model.defaultCategory);
  }

  start();
})(window.ChispasModel, window.ChispasView);