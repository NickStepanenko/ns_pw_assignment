import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { Button, Flex, Form, Input, theme } from "antd";

export function PromptFields({
  optional = false,
  disabled = false,
}: {
  optional?: boolean;
  disabled?: boolean;
}) {
  const { token } = theme.useToken();
  return (
    <Form.List
      name="prompts"
      rules={[
        {
          validator: async (_, prompts: { text: string }[] | undefined) => {
            if ((!optional && !prompts?.length) || (prompts?.length ?? 0) > 10)
              throw new Error(
                optional
                  ? "Add up to 10 prompts."
                  : "Add between 1 and 10 prompts.",
              );
          },
        },
      ]}
    >
      {(fields, { add, remove }, { errors }) => (
        <>
          {fields.map((field, index) => (
            <Flex key={field.key} align="start" gap={token.marginSM}>
              <Form.Item
                name={[field.name, "text"]}
                label={`Prompt ${index + 1}`}
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: "Enter a nonempty prompt or remove it.",
                  },
                  {
                    max: 6000,
                    message: "Keep each prompt within 6000 characters.",
                  },
                ]}
                style={{ flex: 1, minWidth: 0 }}
              >
                <Input.TextArea
                  autoSize={{ minRows: 2, maxRows: 6 }}
                  maxLength={6000}
                  disabled={disabled}
                  placeholder="Ask a question your customers would ask an AI assistant…"
                />
              </Form.Item>
              <Button
                aria-label={`Remove prompt ${index + 1}`}
                icon={<DeleteOutlined />}
                disabled={disabled}
                onClick={() => remove(field.name)}
                style={{ marginTop: token.controlHeight }}
              />
            </Flex>
          ))}
          <Form.ErrorList errors={errors} />
          <Button
            icon={<PlusOutlined />}
            disabled={fields.length >= 10 || disabled}
            onClick={() => add({ text: "" })}
          >
            Add prompt ({fields.length}/10)
          </Button>
        </>
      )}
    </Form.List>
  );
}
