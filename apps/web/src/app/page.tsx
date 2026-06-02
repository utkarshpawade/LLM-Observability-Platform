import { redirect } from "next/navigation";

// The projects list is the app's home.
export default function HomePage(): never {
  redirect("/projects");
}
