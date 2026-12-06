// Command-line argument and environment variable parsing for the live DAG server.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ServerConfig {
    pub plan_path: PathBuf,
    pub repo_dir: Option<PathBuf>,
    pub web_dir: Option<PathBuf>,
    pub port: u16,
    pub host: String,
    pub title: String,
    pub cache_path: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CliOutcome {
    Help,
    Run(ServerConfig),
}

pub const USAGE: &str = "Usage: make-no-mistakes [options]

Options:
  --plan <path>   Path to plan_dag.md (env: DAG_PLAN)
  --repo <path>   Optional git repository root for live HEAD/origin badge (env: DAG_REPO)
  --web <dir>     Optional UI assets directory to watch & live-reload (env: DAG_WEB)
  --port <num>    HTTP listen port, default 4317 (env: PORT)
  --host <addr>   HTTP bind address, default 127.0.0.1 (env: HOST)
  --title <text>  Optional page title override; defaults to H1 of plan_dag.md (env: DAG_TITLE)
  --cache <path>  Optional layout cache JSON path (env: DAG_CACHE)
  -h, --help      Show this help text
";

fn absolutize(cwd: &Path, raw: &str) -> PathBuf {
    let p = Path::new(raw);
    if p.is_absolute() {
        clean_path(p)
    } else {
        clean_path(&cwd.join(p))
    }
}

fn clean_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn find_default_sample_plan(cwd: &Path) -> PathBuf {
    // Check cwd first, then relative to the executable (e.g. target/release/make-no-mistakes -> ../../examples/...).
    let in_cwd = cwd.join("examples/sample_plan_dag.md");
    if in_cwd.exists() {
        return clean_path(&in_cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent();
        for _ in 0..4 {
            if let Some(d) = dir {
                let candidate = d.join("examples/sample_plan_dag.md");
                if candidate.exists() {
                    return clean_path(&candidate);
                }
                dir = d.parent();
            } else {
                break;
            }
        }
    }
    clean_path(&in_cwd)
}

fn find_default_web_dir(cwd: &Path) -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent();
        for _ in 0..4 {
            if let Some(d) = dir {
                let candidate = d.join("web");
                if candidate.join("client.js").is_file() {
                    return Some(clean_path(&candidate));
                }
                dir = d.parent();
            } else {
                break;
            }
        }
    }
    let in_cwd = cwd.join("web");
    if in_cwd.join("client.js").is_file() {
        return Some(clean_path(&in_cwd));
    }
    let manifest_web = Path::new(env!("CARGO_MANIFEST_DIR")).join("web");
    if manifest_web.join("client.js").is_file() {
        return Some(clean_path(&manifest_web));
    }
    None
}

pub fn parse_cli_args(
    argv: &[String],
    env: &HashMap<String, String>,
    cwd: &Path,
) -> Result<CliOutcome, String> {
    let mut plan = env.get("DAG_PLAN").cloned().unwrap_or_default();
    let mut repo = env.get("DAG_REPO").cloned().unwrap_or_default();
    let mut web = env.get("DAG_WEB").cloned().unwrap_or_default();
    let mut port_raw = env
        .get("PORT")
        .cloned()
        .unwrap_or_else(|| "4317".to_string());
    let mut host = env
        .get("HOST")
        .cloned()
        .unwrap_or_else(|| "127.0.0.1".to_string());
    let mut title = env.get("DAG_TITLE").cloned().unwrap_or_default();
    let mut cache = env.get("DAG_CACHE").cloned().unwrap_or_default();

    let mut i = 0;
    while i < argv.len() {
        let arg = argv[i].as_str();
        if arg == "-h" || arg == "--help" {
            return Ok(CliOutcome::Help);
        }
        let mut next = || -> Result<String, String> {
            if i + 1 >= argv.len() {
                return Err(format!("missing value for {arg}"));
            }
            i += 1;
            Ok(argv[i].clone())
        };
        match arg {
            "--plan" => plan = next()?,
            "--repo" => repo = next()?,
            "--web" => web = next()?,
            "--port" => port_raw = next()?,
            "--host" => host = next()?,
            "--title" => title = next()?,
            "--cache" => cache = next()?,
            _ => return Err(format!("unknown option: {arg}")),
        }
        i += 1;
    }

    let port: u16 = port_raw
        .trim()
        .parse::<u16>()
        .map_err(|_| format!("invalid port: {port_raw}"))?;

    let plan_path = if !plan.is_empty() {
        absolutize(cwd, &plan)
    } else if !repo.is_empty() && absolutize(cwd, &repo).join("docs/plan_dag.md").exists() {
        clean_path(&absolutize(cwd, &repo).join("docs/plan_dag.md"))
    } else if cwd.join("docs/plan_dag.md").exists() {
        clean_path(&cwd.join("docs/plan_dag.md"))
    } else {
        find_default_sample_plan(cwd)
    };

    let repo_dir = if repo.is_empty() {
        None
    } else {
        Some(absolutize(cwd, &repo))
    };

    let web_dir = if !web.is_empty() {
        Some(absolutize(cwd, &web))
    } else {
        find_default_web_dir(cwd)
    };

    let cache_path = if !cache.is_empty() {
        absolutize(cwd, &cache)
    } else {
        let mut hasher = Sha256::new();
        hasher.update(plan_path.to_string_lossy().as_bytes());
        let digest = hasher.finalize();
        let hex: String = digest.iter().take(6).map(|b| format!("{b:02x}")).collect();
        std::env::temp_dir().join(format!("make-no-mistakes-cache-{hex}.json"))
    };

    Ok(CliOutcome::Run(ServerConfig {
        plan_path,
        repo_dir,
        web_dir,
        port,
        host,
        title,
        cache_path,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_flags_env_help_and_rejects_invalid_inputs() {
        let cwd = std::env::current_dir().unwrap();
        let empty = HashMap::new();
        assert_eq!(
            parse_cli_args(&["--help".into()], &empty, &cwd).unwrap(),
            CliOutcome::Help
        );

        let flags: Vec<String> = [
            "--plan",
            "examples/sample_plan_dag.md",
            "--repo",
            ".",
            "--web",
            "web",
            "--port",
            "4400",
            "--host",
            "0.0.0.0",
            "--title",
            "Custom DAG",
            "--cache",
            "/tmp/custom-cache.json",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        let CliOutcome::Run(cfg) = parse_cli_args(&flags, &empty, &cwd).unwrap() else {
            panic!("expected Run");
        };
        assert_eq!(cfg.plan_path, cwd.join("examples/sample_plan_dag.md"));
        assert_eq!(cfg.repo_dir, Some(cwd.clone()));
        assert_eq!(cfg.web_dir, Some(cwd.join("web")));
        assert_eq!(cfg.port, 4400);
        assert_eq!(cfg.host, "0.0.0.0");
        assert_eq!(cfg.title, "Custom DAG");
        assert_eq!(cfg.cache_path, PathBuf::from("/tmp/custom-cache.json"));

        let mut env = HashMap::new();
        env.insert("DAG_PLAN".into(), "examples/sample_plan_dag.md".into());
        env.insert("DAG_WEB".into(), "/tmp/custom-web".into());
        env.insert("PORT".into(), "4500".into());
        env.insert("HOST".into(), "127.0.0.1".into());
        env.insert("DAG_TITLE".into(), "Env Title".into());
        let CliOutcome::Run(from_env) = parse_cli_args(&[], &env, &cwd).unwrap() else {
            panic!("expected Run");
        };
        assert_eq!(from_env.web_dir, Some(PathBuf::from("/tmp/custom-web")));
        assert_eq!(from_env.port, 4500);
        assert_eq!(from_env.title, "Env Title");

        assert!(parse_cli_args(&["--unknown".into()], &empty, &cwd)
            .unwrap_err()
            .contains("unknown option"));
        assert!(parse_cli_args(&["--port".into()], &empty, &cwd)
            .unwrap_err()
            .contains("missing value"));
        assert!(
            parse_cli_args(&["--port".into(), "99999".into()], &empty, &cwd)
                .unwrap_err()
                .contains("invalid port")
        );
    }
}
