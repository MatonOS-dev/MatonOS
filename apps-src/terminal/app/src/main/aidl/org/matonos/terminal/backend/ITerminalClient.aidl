package org.matonos.terminal.backend;

oneway interface ITerminalClient {
    void output(in byte[] bytes);
    void exited(int code);
}
