const READ_FROM_ZSH = `exec 3>&1
exec zsh -lic 'print -r -- "\${(P)1}" >&3' zai-quota "$1" >/dev/null 2>&1`;

export async function readZshVariable(execute, name) {
  // Keep the startup messages off stdout while returning the selected value on fd 3.
  const result = await execute("sh", ["-c", READ_FROM_ZSH, "zai-quota", name], { timeout: 10_000 });
  if (result.code !== 0) throw new Error("zsh startup failed");
  return result.stdout.trim() || null;
}

export async function loadApiKey({ appDir, userDir, readTextFile, readEnv, readZshEnv }) {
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
    const shell = config.apiKeyShell;
    if (shell !== undefined && shell !== "zsh") {
      return { error: 'apiKeyShell must be "zsh" when specified' };
    }
    const location = shell ? "zsh startup files" : "Herdr’s environment";
    try {
      const readVariable = shell ? readZshEnv : readEnv;
      const key = (await readVariable(name))?.trim();
      return key ? { key } : {
        error: `${name} is not set in ${location}`,
        diagnostic: `Configured API key variable is not set in ${location}`,
      };
    } catch {
      return {
        error: `Could not read ${name} from ${location}`,
        diagnostic: `Could not read the configured API key variable from ${location}`,
      };
    }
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
