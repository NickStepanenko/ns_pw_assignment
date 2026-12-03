import { Flex, Typography } from "antd";
import { formatRegion, regionDefaults } from "../regional-context";
import type { Project } from "../types";
import styles from "@/app/page.module.css";

export function ProjectRegionSummary({ project }: { project: Project }) {
  const region =
    project.region ??
    (project.scheduleTimeZone
      ? regionDefaults(project.scheduleTimeZone)
      : null);
  return (
    <Flex vertical gap="small" className={styles.wrapAnywhere}>
      <Typography.Text>
        Regional context: {region ? formatRegion(region) : "Not specified"}
      </Typography.Text>
      <Typography.Text type="secondary">
        {project.region
          ? "Uses the project region for manual and scheduled runs."
          : region
            ? "Defaults from the schedule timezone. Edit the project to choose a different market, language or currency."
            : "Set a project region to guide regional prices, availability and language."}
      </Typography.Text>
    </Flex>
  );
}
