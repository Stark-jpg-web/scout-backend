require('../utils/loadEnvironment');
const mongoose = require('mongoose');
const { connect } = require('../utils/database');
const purge = require('../utils/purgeAccounts');

connect()
  .then(purge)
  .then((result) => console.log(JSON.stringify(result)))
  .catch(() => {
    console.error(
      'Account purge failed; retry after resolving database or storage access.',
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
