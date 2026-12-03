export async function loadApiKey({ appDir, userDir, readTextFile, readEnv }) {
  let config;
  try {
    config = JSON.parse(await readTextFile(`${appDir}/zai-quota.json`) ?? "{}");
  } catch {
    return { error: "Could not read zai-quota.json" };
  }

  if (config?.apiKeyEnv !== undefined) {
    const name = config.apiKeyEnv;
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      return { error: "apiKeyEnv must be a valid environment variable name" };
    }
    const key = (await readEnv(name))?.trim();
    return key ? { key } : { error: `${name} is not set in Herdr’s environment` };
  }

  const explicitKey = (await readTextFile(`${appDir}/zai-api-key`))?.trim();
  if (explicitKey) return { key: explicitKey };

  const auth = JSON.parse(await readTextFile(`${userDir}/.local/share/opencode/auth.json`) ?? "{}");
  for (const id of ["zai-coding-plan", "zai"]) {
    const provider = auth?.[id];
    if (provider?.type === "api" && typeof provider.key === "string" && provider.key.trim()) {
      return { key: provider.key.trim() };
    }
  }
  return { error: "Set apiKeyEnv in zai-quota.json, add zai-api-key, or configure Z.ai in OpenCode" };
}
