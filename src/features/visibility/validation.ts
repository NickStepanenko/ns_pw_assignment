import { z } from "zod";
import { PROVIDERS } from "./types";
import { countryOptions, currencyCodes } from "./regional-context";
import {
  MAX_COMPETITOR_BRANDS,
  MAX_COMPETITOR_BRAND_LENGTH,
  normalizeCompetitorBrands,
} from "./competitor-brands";

export const competitorBrandsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, "Competitor names cannot be empty.")
      .max(MAX_COMPETITOR_BRAND_LENGTH)
      .refine(
        (value) => !value.includes(";"),
        "Separate competitor names into individual entries.",
      ),
  )
  .transform(normalizeCompetitorBrands)
  .refine(
    (values) => values.length <= MAX_COMPETITOR_BRANDS,
    `Track up to ${MAX_COMPETITOR_BRANDS} competitor brands per project.`,
  );

export const regionSchema = z
  .object({
    countryCode: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        (value) => countryOptions.some((country) => country.value === value),
        "Choose a valid country or territory.",
      ),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        (value) => currencyCodes.includes(value),
        "Choose a supported ISO currency code.",
      ),
    language: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .refine((value) => {
        try {
          return new Intl.Locale(value).language !== "und";
        } catch {
          return false;
        }
      }, "Use a valid language tag, such as en-GB or nl-NL.")
      .transform((value) => Intl.getCanonicalLocales(value)[0]),
    timeZone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: value }).format();
          return true;
        } catch {
          return false;
        }
      }, "Choose a valid IANA timezone, such as Europe/Amsterdam."),
  })
  .strict();

const promptsSchema = z
  .array(z.string().trim().min(1, "Prompts cannot be empty.").max(6000))
  .max(10);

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
    prompts: promptsSchema.min(1),
    region: regionSchema.nullable().optional(),
    competitorBrands: competitorBrandsSchema.optional(),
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
export const projectInputSchema = runInputSchema
  .pick({
    brandName: true,
    brandUrl: true,
  })
  .extend({
    description: z.string().trim().max(2000).default(""),
    prompts: promptsSchema.default([]),
    region: regionSchema.nullable().optional(),
    competitorBrands: competitorBrandsSchema.optional(),
  });
export const projectUpdateSchema = z
  .object({
    description: z.string().trim().max(2000),
    prompts: promptsSchema,
    region: regionSchema.nullable().optional(),
    competitorBrands: competitorBrandsSchema.optional(),
  })
  .strict();
export const newRunInputSchema = runInputSchema
  .pick({ prompts: true, providers: true })
  .extend({
    // Historical project IDs are deterministic UUID-shaped hashes. Their
    // version bits are not RFC UUID versions; existence is checked in the DB.
    projectId: z
      .string()
      .refine(
        (value) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value),
        "Choose a project.",
      ),
  });
export const analysisInputSchema = z
  .object({ includeInternalLinks: z.boolean() })
  .strict();
export const scheduleInputSchema = z
  .object({
    enabled: z.boolean(),
    frequency: z.enum(["daily", "weekly", "monthly"]),
    time: z
      .string()
      .refine(
        (value) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value),
        "Choose a time in HH:mm format.",
      ),
    timeZone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: value }).format();
          return true;
        } catch {
          return false;
        }
      }, "Choose a valid IANA timezone, such as Europe/Amsterdam."),
    weekday: z.number().int().min(1).max(7).nullable(),
    monthDay: z.number().int().min(1).max(31).nullable(),
    providers: runInputSchema.shape.providers,
  })
  .strict()
  .refine(
    (value) => value.frequency !== "weekly" || value.weekday !== null,
    "Choose a weekday.",
  )
  .refine(
    (value) => value.frequency !== "monthly" || value.monthDay !== null,
    "Choose a day of the month.",
  );
