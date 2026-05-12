export const createBCFTables = async (client) => {
  await client.query(
    `CREATE TABLE IF NOT EXISTS bcf_topics (
      id             VARCHAR(255) PRIMARY KEY,
      title          VARCHAR(255),
      type           VARCHAR(100) DEFAULT 'Probleme',
      priority       VARCHAR(100) DEFAULT 'Normale',
      status         VARCHAR(100) DEFAULT 'Actif',
      zone           VARCHAR(255),
      author_email   VARCHAR(255),
      author_display VARCHAR(255),
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      position3d     JSONB,
      express_id     VARCHAR(255),
      radius         NUMERIC
    )`
  );

  await client.query(
    `CREATE TABLE IF NOT EXISTS bcf_messages (
      id             VARCHAR(255) PRIMARY KEY,
      topic_id       VARCHAR(255) REFERENCES bcf_topics(id) ON DELETE CASCADE,
      author_email   VARCHAR(255),
      author_display VARCHAR(255),
      content        TEXT,
      reply_to       VARCHAR(255),
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`
  );

  console.log("Tables BCF pretes");
};