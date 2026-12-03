import {
  EditOutlined,
  InboxOutlined,
  PlusOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import {
  Button,
  Card,
  Flex,
  Popconfirm,
  Select,
  Tag,
  theme,
  Typography,
} from "antd";
import type { Project } from "../types";
import { SafeLink } from "./presentation";
import { ProjectRegionSummary } from "./project-region-summary";
import styles from "@/app/page.module.css";

export function ProjectSelector({
  projects,
  selected,
  loading,
  submitting,
  onSelect,
  onCreate,
  onEdit,
  onArchive,
  onRestore,
}: {
  projects: Project[];
  selected: Project | null;
  loading: boolean;
  submitting: boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onEdit: () => void;
  onArchive: () => Promise<void>;
  onRestore: () => Promise<void>;
}) {
  const { token } = theme.useToken();
  const groups = [
    {
      label: "Active projects",
      items: projects.filter((project) => !project.archivedAt),
    },
    {
      label: "Archived projects",
      items: projects.filter((project) => project.archivedAt),
    },
  ].filter((group) => group.items.length);
  return (
    <section aria-label="Projects">
      <Card
        size="small"
        title="Project"
        extra={
          <Button
            type="text"
            size="small"
            icon={<PlusOutlined />}
            aria-label="New project"
            onClick={onCreate}
            disabled={submitting || loading}
          >
            New project
          </Button>
        }
      >
        <Flex vertical gap={token.marginSM}>
          <Select
            aria-label="Select project"
            value={selected?.id}
            placeholder="Select a project"
            loading={loading}
            disabled={submitting}
            onChange={onSelect}
            showSearch={{ optionFilterProp: "label" }}
            options={groups.map((group) => ({
              label: group.label,
              options: group.items.map((project) => ({
                value: project.id,
                label: `${project.brandName} · ${new URL(project.brandUrl).hostname}`,
                description: project.description,
              })),
            }))}
            virtual={false}
            optionRender={(option) => {
              const description =
                "description" in option.data &&
                typeof option.data.description === "string"
                  ? option.data.description
                  : "";
              return (
                <Flex
                  vertical
                  gap={token.marginXXS}
                  className={styles.wrapAnywhere}
                >
                  <Typography.Text>{option.label}</Typography.Text>
                  {description && (
                    <Typography.Paragraph
                      type="secondary"
                      ellipsis={{ rows: 2 }}
                      style={{ margin: 0, whiteSpace: "normal" }}
                    >
                      {description}
                    </Typography.Paragraph>
                  )}
                </Flex>
              );
            }}
            style={{ width: "100%" }}
          />
          {selected ? (
            <>
              {selected.description && (
                <Typography.Paragraph
                  className={styles.wrapAnywhere}
                  style={{ margin: 0 }}
                >
                  {selected.description}
                </Typography.Paragraph>
              )}
              <div className={styles.wrapAnywhere}>
                <SafeLink url={selected.brandUrl} />
              </div>
              <ProjectRegionSummary project={selected} />
              <Typography.Text className={styles.wrapAnywhere}>
                Competitor brands:{" "}
                {selected.competitorBrands?.join("; ") || "None configured"}
              </Typography.Text>
              <Flex
                align="center"
                justify="space-between"
                wrap
                gap={token.marginXS}
              >
                <Typography.Text type="secondary">
                  {selected.prompts?.length ?? 0} project prompts
                </Typography.Text>
                <Button
                  size="small"
                  icon={<EditOutlined />}
                  aria-label="Edit project"
                  onClick={onEdit}
                  disabled={submitting || Boolean(selected.archivedAt)}
                >
                  Edit project
                </Button>
              </Flex>
              <Flex
                align="center"
                justify="space-between"
                wrap
                gap={token.marginXS}
              >
                <Typography.Text type="secondary">
                  {selected.runCount} saved{" "}
                  {selected.runCount === 1 ? "run" : "runs"}
                </Typography.Text>
                {selected.archivedAt ? (
                  <Flex gap={token.marginXS} align="center">
                    <Tag>Archived</Tag>
                    <Button
                      size="small"
                      icon={<UndoOutlined />}
                      aria-label="Restore project"
                      onClick={() => void onRestore()}
                      loading={submitting}
                    >
                      Restore project
                    </Button>
                  </Flex>
                ) : (
                  <Popconfirm
                    title="Archive project?"
                    description="Its runs and analysis history will remain available. You can restore it later."
                    okText="Archive"
                    onConfirm={onArchive}
                    disabled={submitting}
                  >
                    <Button
                      size="small"
                      icon={<InboxOutlined />}
                      aria-label="Archive project"
                      loading={submitting}
                    >
                      Archive project
                    </Button>
                  </Popconfirm>
                )}
              </Flex>
            </>
          ) : (
            !loading && (
              <Typography.Text type="secondary">
                Create a project to save its brand name, website, and runs.
              </Typography.Text>
            )
          )}
        </Flex>
      </Card>
    </section>
  );
}
