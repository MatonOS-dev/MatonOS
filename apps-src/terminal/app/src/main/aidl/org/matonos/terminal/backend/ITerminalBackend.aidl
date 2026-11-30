package org.matonos.terminal.backend;

import android.os.Bundle;
import org.matonos.terminal.backend.ITerminalClient;
import org.matonos.terminal.backend.ITerminalSession;

interface ITerminalBackend {
    Bundle info();
    ITerminalSession open(int cols, int rows, ITerminalClient client);
}
