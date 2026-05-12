export const createUserTable = async (client) => {
  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id         SERIAL PRIMARY KEY,
      nom        VARCHAR(100),
      email      VARCHAR(100) UNIQUE,
      motdepasse VARCHAR(100),
      role       VARCHAR(50) NOT NULL DEFAULT 'ouvrier',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`UPDATE users SET role = 'ouvrier' WHERE role IS NULL;`);

  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'created_at'
      ) THEN
        ALTER TABLE users ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
      END IF;

      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'jour'
      ) THEN
        ALTER TABLE users DROP COLUMN jour, DROP COLUMN mois,
                          DROP COLUMN annee, DROP COLUMN heure;
      END IF;

      ALTER TABLE users ALTER COLUMN role SET DEFAULT 'ouvrier';

      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'role' AND is_nullable = 'YES'
      ) THEN
        ALTER TABLE users ALTER COLUMN role SET NOT NULL;
      END IF;

    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'ALTER TABLE ignoré : %', SQLERRM;
    END;
    $$;
  `);

  console.log("✅ Table users prête");
};

// ✅ Fonction correctement définie et exportée
export const createActivityLogTable = async (client) => {
  await client.query(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id         SERIAL PRIMARY KEY,
      user_name  VARCHAR(100),
      user_email VARCHAR(100),
      action     VARCHAR(255),
      target     VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'activity_log' AND column_name = 'user_email'
      ) THEN
        ALTER TABLE activity_log ADD COLUMN user_email VARCHAR(100);
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL; END $$;
  `);

  console.log("✅ Table activity_log prête");
};
