mod cli;
mod layout;
mod markdown;
mod narrow;
mod plan;
mod server;
mod subdag;
mod sugiyama;

use std::collections::HashMap;
use std::process::ExitCode;

use crate::cli::{parse_cli_args, CliOutcome, USAGE};
use crate::server::AppServer;

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let env: HashMap<String, String> = std::env::vars().collect();
    let cwd = match std::env::current_dir() {
        Ok(d) => d,
        Err(e) => {
            eprintln!("error: failed to read current directory: {e}");
            return ExitCode::FAILURE;
        }
    };

    let config = match parse_cli_args(&argv, &env, &cwd) {
        Ok(CliOutcome::Help) => {
            print!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Ok(CliOutcome::Run(cfg)) => cfg,
        Err(err) => {
            eprintln!("error: {err}");
            eprintln!("Run with --help for usage.");
            return ExitCode::FAILURE;
        }
    };

    match AppServer::start(config.clone()) {
        Ok(app) => {
            match &config.web_dir {
                Some(web) => println!(
                    "http://{}/  (plan: {}, web: {})",
                    app.addr(),
                    config.plan_path.display(),
                    web.display()
                ),
                None => println!(
                    "http://{}/  (plan: {}, web: embedded)",
                    app.addr(),
                    config.plan_path.display()
                ),
            }
            app.join();
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
