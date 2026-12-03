cmake_minimum_required(VERSION 3.22.1)
project(maton_terminal_pty C)

add_library(maton_terminal_pty SHARED local_pty.c)
find_library(log-lib log)
target_link_libraries(maton_terminal_pty ${log-lib})
target_compile_options(maton_terminal_pty PRIVATE -Wall -Wextra -Werror)
