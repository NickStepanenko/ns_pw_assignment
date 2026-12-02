import { Button, Card, Tag } from "antd";
import styles from "./page.module.css";

const technologies = [
  "Next.js",
  "TypeScript",
  "Node.js",
  "Ant Design",
  "PostgreSQL",
  "Prisma",
  "Vercel AI SDK",
];

export default function Home() {
  return (
    <main className={styles.main}>
      <p className={styles.eyebrow}>PROJECT STARTER</p>
      <h1>NS PW Assignment</h1>
      <p className={styles.intro}>
        Your workspace is ready. Start building your application with Next.js
        and Ant Design.
      </p>

      <Card title="Installed stack">
        <div className={styles.tags}>
          {technologies.map((technology) => (
            <Tag key={technology} color="blue">
              {technology}
            </Tag>
          ))}
        </div>
        <p className={styles.description}>
          PostgreSQL is configured for local development with Prisma. The Vercel
          AI SDK is installed and ready for your API key.
        </p>
        <div className={styles.actions}>
          <Button type="primary" href="/api/health">
            Check database connection
          </Button>
          <Button
            href="https://nextjs.org/docs"
            target="_blank"
            rel="noopener noreferrer"
          >
            Next.js documentation
          </Button>
        </div>
      </Card>
    </main>
  );
}
