import type { createDemoEnvironment } from "./environment";

let environment: ReturnType<typeof createDemoEnvironment> | null = null;

export function readDemoEnvironment() {
  return environment;
}

export function setDemoEnvironment(value: NonNullable<typeof environment>): void {
  environment = value;
}
