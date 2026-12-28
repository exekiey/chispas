(function (model, view) {
  let colors = [];

  async function evaluate(answer) {
    view.clearMessages();
    view.setBusy(true);

    try {
      const result = model.evaluateAnswer(answer, colors);
      view.renderResult(result);
    } catch (error) {
      view.showError(error.message);
    } finally {
      view.setBusy(false);
    }
  }

  async function start() {
    view.bind(evaluate);
    view.setBusy(true);

    try {
      const database = await model.loadColors();
      colors = database.colors;
      view.renderInfo(database.topic, colors.length);
    } catch (error) {
      view.showError(error.message);
    } finally {
      view.setBusy(false);
    }
  }

  start();
})(window.ChispasModel, window.ChispasView);
