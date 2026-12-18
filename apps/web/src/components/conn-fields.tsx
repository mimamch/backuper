// Connection fields of the database plan types: the plan form and the restore target form.
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type DbType = "postgresql" | "mysql" | "mongodb" | "redis";

type ConnField = { key: string; label: string; secret?: boolean; props?: React.ComponentProps<typeof Input> };
const host: ConnField = { key: "host", label: "Host", props: { required: true, placeholder: "db.example.com" } };
const port: ConnField = { key: "port", label: "Port", props: { required: true, type: "number", min: 1, max: 65535 } };
const database: ConnField = { key: "database", label: "Database", props: { required: true, placeholder: "app" } };
const username: ConnField = { key: "username", label: "Username", props: { required: true, autoComplete: "off" } };
const password: ConnField = { key: "password", label: "Password", secret: true };
// hosted Postgres (Supabase) mixes in system schemas the user doesn't own and can't drop
const schemas: ConnField = { key: "schemas", label: "Schemas (optional)", props: { placeholder: "All schemas, or e.g. public, app", autoComplete: "off" } };
/** Connection fields per database type, and their defaults. */
export const CONN: Record<DbType, { fields: ConnField[]; defaults: Record<string, string> }> = {
  postgresql: { fields: [host, port, database, username, password, schemas], defaults: { port: "5432", username: "postgres" } },
  mysql: { fields: [host, port, database, username, password], defaults: { port: "3306", username: "root" } },
  mongodb: {
    fields: [
      {
        key: "uri",
        label: "Connection string",
        secret: true,
        props: { required: true, className: "font-mono", placeholder: "mongodb://user:pass@host:27017/?authSource=admin" },
      },
      database,
    ],
    defaults: {},
  },
  redis: {
    fields: [host, port, { ...username, props: { autoComplete: "off", placeholder: "default" } }, password],
    defaults: { port: "6379" },
  },
};

/** The `config` the server expects for a type (it validates and coerces: planConfig in handlers.ts). */
export const connConfig = (type: DbType, conn: Record<string, string>) =>
  Object.fromEntries(CONN[type].fields.map((f) => [f.key, conn[f.key] ?? ""]));

export const ConnFields = ({
  type,
  conn,
  onChange,
  keepSecrets = false,
}: {
  type: DbType;
  conn: Record<string, string>;
  onChange: (conn: Record<string, string>) => void;
  /** editing: a blank secret keeps the saved one */
  keepSecrets?: boolean;
}) => (
  <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-[1fr_7rem]">
    {CONN[type].fields.map((f) => (
      // port sits beside host; every other field starts its own row
      <Field key={f.key} className={f.key === "port" ? undefined : "sm:col-start-1"}>
        <FieldLabel htmlFor={`conn-${f.key}`}>{f.label}</FieldLabel>
        <Input
          id={`conn-${f.key}`}
          value={conn[f.key] ?? ""}
          onChange={(e) => onChange({ ...conn, [f.key]: e.target.value })}
          {...f.props}
          {...(f.secret && { type: "password", autoComplete: "new-password" })}
          {...(f.secret &&
            keepSecrets && {
              required: false,
              placeholder: `Leave blank to keep the saved ${f.label.toLowerCase()}`,
            })}
        />
      </Field>
    ))}
  </div>
);
