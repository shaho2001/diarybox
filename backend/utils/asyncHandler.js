// Express 4 does not catch rejected promises from async handlers; without this a
// thrown error inside an async route becomes an unhandled rejection and can crash Node.
module.exports = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
