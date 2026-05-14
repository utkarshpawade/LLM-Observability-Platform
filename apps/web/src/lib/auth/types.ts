/** The application's notion of "who is making this request". */
export interface CurrentUser {
  /** Postgres users.id (ULID). */
  id: string;
  email: string;
  name: string | null;
}
