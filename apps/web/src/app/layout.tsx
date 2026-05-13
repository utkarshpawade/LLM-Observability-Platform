import type { ReactNode } from "react";

export const metadata = {
  title: "Lensight",
  description: "LLM observability platform — traces, prompts, evals.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily:
            "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
          background: "#0b0d10",
          color: "#e6e6e6",
        }}
      >
        {children}
      </body>
    </html>
  );
}
