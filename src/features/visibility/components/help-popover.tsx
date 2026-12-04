import { useId, useState, type ReactNode } from "react";
import { QuestionCircleOutlined, WarningOutlined } from "@ant-design/icons";
import { Button, Popover, theme } from "antd";

export function HelpPopover({
  label,
  title,
  warning = false,
  children,
}: {
  label: string;
  title?: ReactNode;
  warning?: boolean;
  children: ReactNode;
}) {
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return (
    <Popover
      trigger={warning ? ["hover", "click"] : "click"}
      open={open}
      onOpenChange={setOpen}
      title={title ?? label}
      content={
        <div
          id={contentId}
          style={{
            maxHeight: `calc(100dvh - ${token.marginLG * 4}px)`,
            overflowY: "auto",
            overflowWrap: "anywhere",
          }}
        >
          {children}
        </div>
      }
      styles={{
        root: {
          maxWidth: `min(${token.screenXS}px, calc(100vw - ${token.margin * 2}px))`,
        },
      }}
      destroyOnHidden
    >
      <Button
        type="text"
        size="small"
        icon={warning ? <WarningOutlined /> : <QuestionCircleOutlined />}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? contentId : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            event.stopPropagation();
          }
        }}
        style={{
          color: warning ? token.colorWarningText : token.colorTextSecondary,
          flexShrink: 0,
        }}
      />
    </Popover>
  );
}
