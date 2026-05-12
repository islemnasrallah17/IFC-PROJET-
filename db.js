import pkg from "pg";
const { Client } = pkg;

// Configuration de la connexion PostgreSQL
const client = new Client({
  user: "postgres",
  host: "localhost",
  database: "testdb",
  password: "1234",
  port: 5432,
});

export default client;