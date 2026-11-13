@echo off
set "NEXGILE_BUN_BIN=%NEXGILE_BUN%"
if "%NEXGILE_BUN_BIN%"=="" set "NEXGILE_BUN_BIN=bun"
set "NEXGILE_COMMANDS_BIN=%NEXGILE_COMMANDS_ENTRY%"
if "%NEXGILE_COMMANDS_BIN%"=="" set "NEXGILE_COMMANDS_BIN=%NEXGILE_CLI_ENTRY%"
if "%NEXGILE_COMMANDS_BIN%"=="" goto unavailable
if not exist "%NEXGILE_COMMANDS_BIN%" goto unavailable
if "%NEXGILE_CLI_JSON_ONLY%"=="" set "NEXGILE_CLI_JSON_ONLY=1"
"%NEXGILE_BUN_BIN%" run "%NEXGILE_COMMANDS_BIN%" %*
exit /b %ERRORLEVEL%
:unavailable
echo craft-agent is not available in this build of Nexgile Code. Edit the configuration files the bundled docs describe and check them with the config_validate tool. 1>&2
exit /b 127
