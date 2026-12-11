// Prices are always computed on the server — the client only sends *what* was
// chosen (item ids, budget option, box size), never *how much* it costs.

const QUIZ_SIZES = [
  { label: 'بۆکسی بچووک', mult: 0.75 },
  { label: 'بۆکسی مامناوەند', mult: 1 },
  { label: 'بۆکسی گەورە', mult: 1.35 },
];
const DEFAULT_BUDGET = { min_price: 28000, max_price: 48000 };

function roundTo500(n) {
  return Math.round(n / 500) * 500;
}

function quizPrice(budgetOption, sizeIdx) {
  const lo = (budgetOption && budgetOption.min_price) || DEFAULT_BUDGET.min_price;
  const hi = (budgetOption && budgetOption.max_price) || DEFAULT_BUDGET.max_price;
  const size = QUIZ_SIZES[sizeIdx] || QUIZ_SIZES[1];
  return roundTo500(((lo + hi) / 2) * size.mult);
}

function applyDiscount(price, percent) {
  return Math.max(0, roundTo500(price * (1 - percent / 100)));
}

module.exports = { QUIZ_SIZES, quizPrice, applyDiscount, roundTo500 };
