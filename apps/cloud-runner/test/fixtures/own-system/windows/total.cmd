@echo off
rem A program that expects the old command line.
setlocal enabledelayedexpansion
for /f "tokens=2" %%t in ('bin\Release\Shop.exe %1') do set total=%%t
echo The total of %1 pieces is !total!
