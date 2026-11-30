package org.matonos.terminal.backend;

interface ITerminalSession {
    void write(in byte[] bytes);
    void resize(int cols, int rows);
    void close();
}
