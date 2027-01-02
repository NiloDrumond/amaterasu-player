use amaterasu_sync::cli::Cli;
use clap::Parser;

fn main() {
    let cli = Cli::parse();
    std::process::exit(amaterasu_sync::app::run(cli));
}
