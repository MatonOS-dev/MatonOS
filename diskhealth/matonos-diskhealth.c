#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/fs.h>
#include <linux/types.h>
#include <android/log.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/system_properties.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

#define TAG "MatonDiskHealth"
#define ALOGE(format, ...) __android_log_print(ANDROID_LOG_ERROR, TAG, "pid=%d " format, getpid(), ##__VA_ARGS__)
#define ALOGI(format, ...) __android_log_print(ANDROID_LOG_INFO, TAG, "pid=%d " format, getpid(), ##__VA_ARGS__)
#define NVME_IOCTL_ADMIN_CMD _IOWR('N', 0x41, struct nvme_admin_cmd)
#define CLOSE(fd) do { \
    int close_fd_ = (fd); \
    ALOGI("close fd=%d at %s:%d", close_fd_, __FILE__, __LINE__); \
    if (close(close_fd_) < 0) { int close_errno_ = errno; \
        ALOGE("close failed fd=%d at %s:%d errno=%d (%s)", close_fd_, __FILE__, __LINE__, close_errno_, strerror(close_errno_)); } \
} while (0)

struct nvme_admin_cmd {
    uint8_t opcode, flags;
    uint16_t rsvd1;
    uint32_t nsid, cdw2, cdw3;
    uint64_t metadata, addr;
    uint32_t metadata_len, data_len;
    uint32_t cdw10, cdw11, cdw12, cdw13, cdw14, cdw15;
    uint32_t timeout_ms, result;
};

static uint64_t le64(const unsigned char *p) {
    uint64_t v = 0;
    for (unsigned int i = 0; i < 8; ++i) v |= (uint64_t)p[i] << (i * 8);
    return v;
}
static uint64_t le48(const unsigned char *p) {
    uint64_t v = 0;
    for (unsigned int i = 0; i < 6; ++i) v |= (uint64_t)p[i] << (i * 8);
    return v;
}

static int read_json_string(const char *line, const char *key, char *out, size_t cap) {
    char needle[64];
    int n = snprintf(needle, sizeof(needle), "\"%s\"", key);
    if (n < 0 || (size_t)n >= sizeof(needle)) return -1;
    const char *p = strstr(line, needle);
    if (p == NULL) return -1;
    p = strchr(p + n, ':');
    if (p == NULL) return -1;
    do { ++p; } while (*p == ' ' || *p == '\t');
    if (*p++ != '"') return -1;
    size_t i = 0;
    while (*p && *p != '"' && i + 1 < cap) out[i++] = *p++;
    if (*p != '"') return -1;
    out[i] = '\0';
    return 0;
}

static int valid_disk_name(const char *name) {
    if (*name == '\0') return 0;
    for (const char *p = name; *p; ++p)
        if (!( (*p >= 'a' && *p <= 'z') || (*p >= '0' && *p <= '9') || *p == '_' || *p == '-')) return 0;
    return 1;
}

static int nvme_log(int fd, unsigned char log_page[512], unsigned int log_id) {
    memset(log_page, 0, 512);
    struct nvme_admin_cmd cmd;
    memset(&cmd, 0, sizeof(cmd));
    cmd.opcode = 0x02; /* Get Log Page */
    cmd.nsid = 0xffffffffu;
    cmd.addr = (uint64_t)(uintptr_t)log_page;
    cmd.data_len = 512;
    cmd.cdw10 = (127u << 16) | (log_id & 0xffu);
    cmd.timeout_ms = 5000;
    if (ioctl(fd, NVME_IOCTL_ADMIN_CMD, &cmd) < 0) {
        int saved = errno;
        ALOGE("NVMe Get Log Page failed fd=%d errno=%d (%s)", fd, saved, strerror(saved));
        return -1;
    }
    return 0;
}

static void nvme_health(int fd, int self_test, int test_status) {
    unsigned char log[512];
    if (test_status) {
        if (nvme_log(fd, log, 0x06) < 0) { puts("{\"testStatus\":\"Not available\"}"); return; }
        unsigned int operation = log[0] & 0x0f;
        unsigned int completion = (log[0] >> 4) & 0x0f;
        const char *status = operation ? "Running" : completion == 0 ? "No test recorded" : completion == 1 ? "Completed" : "Completed with error";
        printf("{\"testStatus\":\"%s\",\"completionCode\":%u}\n", status, completion);
        return;
    }
    if (self_test) {
        struct nvme_admin_cmd cmd;
        memset(&cmd, 0, sizeof(cmd));
        cmd.opcode = 0x14; /* Device Self-test: short test */
        cmd.nsid = 0xffffffffu;
        cmd.cdw10 = 1;
        cmd.timeout_ms = 5000;
        if (ioctl(fd, NVME_IOCTL_ADMIN_CMD, &cmd) < 0) {
            int saved = errno;
            ALOGE("NVMe short self-test start failed fd=%d errno=%d (%s)", fd, saved, strerror(saved));
            printf("{\"message\":\"Self-test could not start\",\"errno\":%d}\n", saved);
            return;
        }
        puts("{\"message\":\"NVMe short self-test started\"}");
        return;
    }
    if (nvme_log(fd, log, 0x02) < 0) { puts("{\"health\":\"Not available\",\"smart\":{}}"); return; }
    unsigned int kelvin = (unsigned int)log[1] | ((unsigned int)log[2] << 8);
    int temp = kelvin ? (int)kelvin - 273 : -1;
    printf("{\"health\":\"%s\",\"smart\":{\"Critical warning\":%u,\"Temperature °C\":%d,\"Available spare %%\":%u,\"Percentage used\":%u,\"Data units read\":%llu,\"Data units written\":%llu,\"Power-on hours\":%llu,\"Unsafe shutdowns\":%llu,\"Media errors\":%llu}}\n",
        log[0] ? "Warning" : "Healthy", log[0], temp, log[3], log[5],
        (unsigned long long)le64(log + 32), (unsigned long long)le64(log + 48),
        (unsigned long long)le64(log + 128), (unsigned long long)le64(log + 144),
        (unsigned long long)le64(log + 160));
}

/* SATA SMART comes from the matonos_ata_smart kernel module (no raw I/O
 * capability needed): /sys/devices/virtual/ata_smart/H:C:T:L/. */
#define SCSI_IOCTL_GET_IDLUN_ 0x5382
#define SCSI_IOCTL_GET_BUS_NUMBER_ 0x5386
static int ata_smart_dir(int fd, char *dir, size_t dir_len) {
    int idlun[2] = {0}, bus = 0;
    if (ioctl(fd, SCSI_IOCTL_GET_IDLUN_, idlun) < 0 || ioctl(fd, SCSI_IOCTL_GET_BUS_NUMBER_, &bus) < 0) {
        int saved = errno; ALOGE("SCSI address lookup failed fd=%d errno=%d (%s)", fd, saved, strerror(saved));
        return -1;
    }
    int length = snprintf(dir, dir_len, "/sys/devices/virtual/ata_smart/%d:%d:%d:%d",
            bus, (idlun[0] >> 16) & 0xff, idlun[0] & 0xff, (idlun[0] >> 8) & 0xff);
    return length < 0 || (size_t)length >= dir_len ? -1 : 0;
}

static ssize_t ata_smart_read(const char *dir, const char *name, void *buffer, size_t length) {
    char path[320];
    snprintf(path, sizeof(path), "%s/%s", dir, name);
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        int saved = errno;
        if (saved != ENOENT) ALOGE("SMART sysfs open failed path=%s errno=%d (%s)", path, saved, strerror(saved));
        return -1;
    }
    size_t total = 0;
    while (total < length) {
        ssize_t count = read(fd, (char *)buffer + total, length - total);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) { int saved = errno; ALOGE("SMART sysfs read failed path=%s errno=%d (%s)", path, saved, strerror(saved)); CLOSE(fd); return -1; }
        if (count == 0) break;
        total += (size_t)count;
    }
    CLOSE(fd);
    return (ssize_t)total;
}

static void ata_health(int fd, int self_test, int test_status) {
    char dir[256];
    struct stat st;
    if (ata_smart_dir(fd, dir, sizeof(dir)) < 0 || stat(dir, &st) < 0) {
        if (self_test) puts("{\"message\":\"Self-test is not available over this adapter\"}");
        else if (test_status) puts("{\"testStatus\":\"Not available over this adapter\"}");
        else puts("{\"health\":\"Not available\",\"smart\":{}}");
        return;
    }
    if (self_test) {
        char path[320];
        snprintf(path, sizeof(path), "%s/short_self_test", dir);
        int test_fd = open(path, O_WRONLY | O_CLOEXEC);
        if (test_fd < 0 || write(test_fd, "1", 1) != 1) {
            int saved = errno; ALOGE("SMART self-test start failed path=%s errno=%d (%s)", path, saved, strerror(saved));
            if (test_fd >= 0) CLOSE(test_fd);
            puts("{\"message\":\"Self-test is not available over this adapter\"}"); return;
        }
        CLOSE(test_fd);
        puts("{\"message\":\"SATA SMART short self-test started\"}");
        return;
    }
    if (test_status) {
        unsigned char log[512];
        if (ata_smart_read(dir, "self_test_log", log, sizeof(log)) != (ssize_t)sizeof(log)) {
            puts("{\"testStatus\":\"Not available over this adapter\"}"); return;
        }
        unsigned int result = log[3];
        const char *label = log[2] == 0 ? "No test recorded" :
                (result & 0xf0) == 0xf0 ? "Running" : result == 0 ? "Completed" : "Completed with error";
        printf("{\"testStatus\":\"%s\",\"completionCode\":%u}\n", label, result);
        return;
    }
    unsigned char data[512];
    if (ata_smart_read(dir, "smart_data", data, sizeof(data)) != (ssize_t)sizeof(data)) {
        puts("{\"health\":\"Not available\",\"smart\":{}}"); return;
    }
    int temperature = -1, hours = -1, reallocated = -1, pending = -1, uncorrectable = -1;
    for (int offset = 2; offset + 12 <= 362; offset += 12) {
        unsigned int id = data[offset];
        uint64_t raw = le48(data + offset + 5);
        if (id == 5) reallocated = (int)raw;
        else if (id == 9) hours = (int)raw;
        else if (id == 194 || id == 190) temperature = (int)(raw & 0xff);
        else if (id == 197) pending = (int)raw;
        else if (id == 198) uncorrectable = (int)raw;
    }
    char status[16] = {0};
    ssize_t status_length = ata_smart_read(dir, "status", status, sizeof(status) - 1);
    const char *health = status_length > 0 && strncmp(status, "ok", 2) == 0 ? "Healthy" :
            status_length > 0 && strncmp(status, "failing", 7) == 0 ? "Failing" : "Unknown";
    printf("{\"health\":\"%s\",\"smart\":{\"Temperature °C\":%d,\"Power-on hours\":%d,\"Reallocated sectors\":%d,\"Pending sectors\":%d,\"Uncorrectable sectors\":%d}}\n",
        health, temperature, hours, reallocated, pending, uncorrectable);
}

static void handle_request(int client) {
    struct ucred peer;
    socklen_t peer_len = sizeof(peer);
    if (getsockopt(client, SOL_SOCKET, SO_PEERCRED, &peer, &peer_len) < 0) {
        int saved = errno; ALOGE("SO_PEERCRED failed fd=%d errno=%d (%s)", client, saved, strerror(saved));
        dprintf(client, "{\"error\":\"peer credentials unavailable\"}\n"); return;
    }
    char peer_context[128]; socklen_t context_len = sizeof(peer_context);
    if (getsockopt(client, SOL_SOCKET, SO_PEERSEC, peer_context, &context_len) < 0) {
        int saved = errno; ALOGE("SO_PEERSEC failed fd=%d uid=%u errno=%d (%s)", client, peer.uid, saved, strerror(saved));
        dprintf(client, "{\"error\":\"peer security context unavailable\"}\n"); return;
    }
    peer_context[context_len < sizeof(peer_context) ? context_len : sizeof(peer_context) - 1] = '\0';
    char bridge_uid_value[PROP_VALUE_MAX] = {0};
    int property_length = __system_property_get("sys.maton.systembridge_uid", bridge_uid_value);
    char *uid_end = NULL;
    long bridge_uid = property_length > 0 ? strtol(bridge_uid_value, &uid_end, 10) : -1;
    const char *bridge_context = "u:r:matonos_system_bridge:s0";
    size_t bridge_context_length = strlen(bridge_context);
    int context_matches = strncmp(peer_context, bridge_context, bridge_context_length) == 0 &&
            (peer_context[bridge_context_length] == '\0' || peer_context[bridge_context_length] == ':');
    if (!context_matches || uid_end == bridge_uid_value || *uid_end != '\0' || bridge_uid != peer.uid) {
        ALOGE("Rejected peer fd=%d uid=%u context=%s", client, peer.uid, peer_context);
        dprintf(client, "{\"error\":\"caller is not the system bridge\"}\n"); return;
    }
    char line[512] = {0};
    ssize_t count = read(client, line, sizeof(line) - 1);
    if (count < 0) { int saved = errno; ALOGE("request read failed fd=%d uid=%u errno=%d (%s)", client, peer.uid, saved, strerror(saved)); return; }
    char command[64], disk[128];
    if (read_json_string(line, "command", command, sizeof(command)) < 0 ||
        read_json_string(line, "disk", disk, sizeof(disk)) < 0 || !valid_disk_name(disk)) {
        ALOGE("Invalid request fd=%d uid=%u", client, peer.uid);
        dprintf(client, "{\"error\":\"invalid request\"}\n"); return;
    }
    if (strcmp(command, "get_health") != 0 && strcmp(command, "quick_self_test") != 0 && strcmp(command, "get_test_status") != 0) {
        ALOGE("Unknown disk health command fd=%d uid=%u command=%s", client, peer.uid, command);
        dprintf(client, "{\"error\":\"unknown command\"}\n"); return;
    }
    char path[256];
    int length = snprintf(path, sizeof(path), "/dev/block/%s", disk);
    if (length < 0 || (size_t)length >= sizeof(path)) { dprintf(client, "{\"error\":\"device path too long\"}\n"); return; }
    struct stat st;
    if (stat(path, &st) < 0 || !S_ISBLK(st.st_mode)) {
        int saved = errno; ALOGE("Disk node is missing or not block fd=%d uid=%u path=%s errno=%d (%s)", client, peer.uid, path, saved, strerror(saved));
        dprintf(client, "{\"health\":\"Not available\",\"smart\":{}}\n"); return;
    }
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        int saved = errno; ALOGE("Disk open failed uid=%u path=%s errno=%d (%s)", peer.uid, path, saved, strerror(saved));
        dprintf(client, "{\"health\":\"Not available\",\"smart\":{}}\n"); return;
    }
    int self_test = strcmp(command, "quick_self_test") == 0;
    int test_status = strcmp(command, "get_test_status") == 0;
    if (strstr(disk, "nvme") == disk) nvme_health(fd, self_test, test_status);
    else if (disk[0] == 's' && disk[1] == 'd') ata_health(fd, self_test, test_status);
    else puts("{\"health\":\"Not available\",\"smart\":{}}");
    CLOSE(fd);
}

int main(void) {
    // init names the variable ANDROID_SOCKET_<name> with non-alphanumerics turned into '_'.
    const char *socket_env = getenv("ANDROID_SOCKET_matonos_diskhealth");
    if (socket_env == NULL) { ALOGE("init socket environment missing name=ANDROID_SOCKET_matonos_diskhealth"); return 1; }
    char *end = NULL; long socket_fd = strtol(socket_env, &end, 10);
    if (end == socket_env || *end != '\0' || socket_fd < 0 || socket_fd > INT32_MAX) {
        ALOGE("invalid init socket fd value=%s", socket_env); return 1;
    }
    int server = (int)socket_fd;
    // init only creates and binds the socket; listening is the daemon's job.
    if (listen(server, SOMAXCONN) < 0) {
        int saved = errno; ALOGE("listen failed fd=%d errno=%d (%s)", server, saved, strerror(saved)); return 1;
    }
    for (;;) {
        int client = accept4(server, NULL, NULL, SOCK_CLOEXEC);
        if (client < 0) {
            if (errno == EINTR || errno == ECONNABORTED) continue;
            int saved = errno; ALOGE("accept failed fd=%d errno=%d (%s)", server, saved, strerror(saved)); return 1;
        }
        int output_pipe[2];
        if (pipe(output_pipe) < 0) {
            int saved = errno; ALOGE("pipe failed client_fd=%d errno=%d (%s)", client, saved, strerror(saved));
            dprintf(client, "{\"health\":\"Not available\",\"smart\":{}}\n");
        } else {
            pid_t child = fork();
            if (child == 0) {
                CLOSE(server);
                CLOSE(output_pipe[0]);
                if (dup2(output_pipe[1], STDOUT_FILENO) < 0) { int saved = errno; ALOGE("dup2 stdout failed fd=%d errno=%d (%s)", output_pipe[1], saved, strerror(saved)); _exit(1); }
                CLOSE(output_pipe[1]);
                handle_request(client);
                if (fflush(stdout) != 0) { int saved = errno; ALOGE("stdout flush failed client_fd=%d errno=%d (%s)", client, saved, strerror(saved)); }
                CLOSE(client);
                _exit(0);
            }
            if (child < 0) { int saved = errno; ALOGE("fork failed client_fd=%d errno=%d (%s)", client, saved, strerror(saved)); }
            CLOSE(output_pipe[1]);
            char response[2048]; ssize_t n = read(output_pipe[0], response, sizeof(response));
            if (n > 0 && write(client, response, (size_t)n) < 0) { int saved = errno; ALOGE("client response write failed fd=%d errno=%d (%s)", client, saved, strerror(saved)); }
            if (n == 0) ALOGE("health worker returned no response client_fd=%d", client);
            CLOSE(output_pipe[0]);
            if (child > 0) waitpid(child, NULL, 0);
        }
        CLOSE(client);
    }
}
