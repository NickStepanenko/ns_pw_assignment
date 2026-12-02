import { z } from "zod";
import { PROVIDERS } from "./types";

export const runInputSchema = z
  .object({
    brandName: z.string().trim().min(1, "Enter a brand name.").max(400),
    brandUrl: z
      .string()
      .trim()
      .max(400)
      .url("Enter a valid website URL.")
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            ["http:", "https:"].includes(url.protocol) &&
            !url.username &&
            !url.password
          );
        } catch {
          return false;
        }
      }, "Use an HTTP or HTTPS website URL without credentials."),
    prompts: z
      .array(z.string().trim().min(1, "Prompts cannot be empty.").max(6000))
      .min(1)
      .max(10),
    providers: z
      .array(z.enum(PROVIDERS))
      .min(1)
      .max(4)
      .refine(
        (values) => new Set(values).size === values.length,
        "Choose each provider only once.",
      ),
  })
  .strict();
export const overrideSchema = z
  .object({ override: z.enum(["accurate", "inaccurate"]).nullable() })
  .strict();
