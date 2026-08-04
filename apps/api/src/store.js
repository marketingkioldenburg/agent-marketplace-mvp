const { cloneState } = require("../../../packages/shared/src/marketplace");

const state = cloneState();

function getState() {
  return state;
}

module.exports = {
  getState,
};
