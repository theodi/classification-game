const { MongoClient } = require("mongodb");
const connectionString = process.env.MONGO_URI;
const database = process.env.MONGO_DB;
const client = new MongoClient(connectionString);

let dbConnection;

module.exports = {
  connectToServer: function (callback) {
    client
      .connect()
      .then(function () {
        dbConnection = client.db(database);
        console.log("Successfully connected to MongoDB.");
        return callback();
      })
      .catch(function (err) {
        return callback(err);
      });
  },

  getDb: function () {
    return dbConnection;
  },
};
