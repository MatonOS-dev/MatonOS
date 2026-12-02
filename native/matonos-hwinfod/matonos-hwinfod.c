#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/types.h>
#include <android/log.h>
#include <matonos_ipc.h>
#include <stdint.h>
#include <stdarg.h>
#include <stdio.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

#define TAG "matonos-hwinfod"
#define ALOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)
#define ALOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define NVME_IOCTL_ADMIN_CMD _IOWR('N', 0x41, struct nvme_admin_cmd)
#define CLOSE(fd) do { int close_fd_ = (fd); ALOGI("close fd=%d at %s:%d", close_fd_, __FILE__, __LINE__); if (close(close_fd_) < 0) { int e_ = errno; ALOGE("close failed fd=%d errno=%d (%s)", close_fd_, e_, strerror(e_)); } } while (0)

struct nvme_admin_cmd { uint8_t opcode, flags; uint16_t rsvd1; uint32_t nsid, cdw2, cdw3; uint64_t metadata, addr; uint32_t metadata_len, data_len, cdw10, cdw11, cdw12, cdw13, cdw14, cdw15, timeout_ms, result; };
struct buffer { char *p; size_t n, cap; };
static MatonosIpcServer *server;

static int add(struct buffer *b, const char *s) {
    size_t n = strlen(s);
    if (n > SIZE_MAX - b->n - 1) return -1;
    if (b->n + n + 1 > b->cap) { size_t cap = b->cap ? b->cap : 1024; while (cap < b->n + n + 1) { if (cap > SIZE_MAX / 2) return -1; cap *= 2; } char *p = realloc(b->p, cap); if (!p) return -1; b->p = p; b->cap = cap; }
    memcpy(b->p + b->n, s, n + 1); b->n += n; return 0;
}
static int fmt(struct buffer *b, const char *f, ...) {
    va_list ap; va_start(ap, f); va_list copy; va_copy(copy, ap); int n = vsnprintf(NULL, 0, f, copy); va_end(copy);
    if (n < 0) { va_end(ap); return -1; }
    size_t need = b->n + (size_t)n + 1; if (need > b->cap) { size_t cap = b->cap ? b->cap : 1024; while (cap < need) cap *= 2; char *p = realloc(b->p, cap); if (!p) { va_end(ap); return -1; } b->p = p; b->cap = cap; }
    vsnprintf(b->p + b->n, b->cap - b->n, f, ap); va_end(ap); b->n += (size_t)n; return 0;
}
static void quote(struct buffer *b, const char *s) { add(b, "\""); for (; *s; s++) { char c[3] = {0}; if (*s == '"' || *s == '\\') { c[0] = '\\'; c[1] = *s; } else if ((unsigned char)*s < 0x20) { c[0] = ' '; } else { c[0] = *s; } add(b, c); } add(b, "\""); }
static int read_text(const char *path, char *out, size_t cap) { int fd = open(path, O_RDONLY | O_CLOEXEC); if (fd < 0) { int e=errno; if(e!=ENOENT) ALOGE("sysfs open failed path=%s errno=%d (%s)",path,e,strerror(e)); errno=e; return -1; } ssize_t n = read(fd, out, cap - 1); int e = errno; CLOSE(fd); if (n < 0) { ALOGE("sysfs read failed path=%s errno=%d (%s)",path,e,strerror(e)); errno = e; return -1; } while (n > 0 && (out[n-1] == '\n' || out[n-1] == '\r' || out[n-1] == ' ')) n--; out[n] = 0; char *lead = out; while (*lead == ' ') lead++; if (lead != out) memmove(out, lead, strlen(lead) + 1); return 0; }
static int read_num(const char *path, unsigned long long *v) { char s[64]; if (read_text(path, s, sizeof(s)) < 0) return -1; char *end; errno = 0; unsigned long long x = strtoull(s, &end, 10); if (errno || end == s || *end) return -1; *v = x; return 0; }
static int starts(const char *s, const char *p) { return strncmp(s, p, strlen(p)) == 0; }
static int transport(const char *name, const char *resolved) { if (strstr(resolved,"nvme")) return 1; if (strstr(resolved,"usb")) return 2; if (strstr(resolved,"virtio") || starts(name,"vd")) return 3; if (strstr(resolved,"ata") || strstr(resolved,"sata")) return 4; if (starts(name,"sd")) return 5; return 0; }
static const char *trans_name(int t) { static const char *v[] = {"Other","NVMe","USB","virtio","SATA","SCSI"}; return v[t]; }
static uint64_t le64(const unsigned char *p) { uint64_t v=0; for (unsigned i=0;i<8;i++) v |= (uint64_t)p[i] << (i*8); return v; }
static uint64_t le48(const unsigned char *p) { uint64_t v=0; for (unsigned i=0;i<6;i++) v |= (uint64_t)p[i] << (i*8); return v; }
static int nvme_log(int fd, unsigned char *p, unsigned id) { struct nvme_admin_cmd c={0}; c.opcode=2; c.nsid=0xffffffffu; c.addr=(uint64_t)(uintptr_t)p; c.data_len=512; c.cdw10=(127u<<16)|(id&255u); c.timeout_ms=5000; if (ioctl(fd,NVME_IOCTL_ADMIN_CMD,&c)<0) { int e=errno; ALOGE("NVMe Get Log Page failed fd=%d errno=%d (%s)",fd,e,strerror(e)); return -1; } return 0; }
static int health(const char *name, struct buffer *b) {
    char path[256], real[PATH_MAX]; snprintf(path,sizeof(path),"/dev/block/%s",name); int fd=open(path,O_RDONLY|O_CLOEXEC); if(fd<0){int e=errno; ALOGE("disk open failed path=%s errno=%d (%s)",path,e,strerror(e)); return fmt(b,"\"health\":\"Not available\",\"smart\":{}");}
    if (starts(name,"nvme")) { unsigned char l[512]; if(nvme_log(fd,l,2)<0){CLOSE(fd);return fmt(b,"\"health\":\"Not available\",\"smart\":{}");} unsigned k=l[1]|((unsigned)l[2]<<8); CLOSE(fd); return fmt(b,"\"health\":\"%s\",\"smart\":{\"Critical warning\":%u,\"Temperature °C\":%d,\"Available spare %%\":%u,\"Percentage used\":%u,\"Data units read\":%llu,\"Data units written\":%llu,\"Power-on hours\":%llu,\"Unsafe shutdowns\":%llu,\"Media errors\":%llu}",l[0]?"Warning":"Healthy",l[0],k?(int)k-273:-1,l[3],l[5],(unsigned long long)le64(l+32),(unsigned long long)le64(l+48),(unsigned long long)le64(l+128),(unsigned long long)le64(l+144),(unsigned long long)le64(l+160)); }
    if (realpath("/sys/block",real)) { char link[PATH_MAX], target[PATH_MAX]; snprintf(link,sizeof(link),"/sys/block/%s/device",name); if(realpath(link,target)) { char *p=strrchr(target,'/'); if(p && p[1]) { p++; char smart[PATH_MAX]; snprintf(smart,sizeof(smart),"/sys/devices/virtual/ata_smart/%s",p); char dat[PATH_MAX],sta[PATH_MAX]; snprintf(dat,sizeof(dat),"%s/smart_data",smart); snprintf(sta,sizeof(sta),"%s/status",smart); unsigned char d[512]; char status[32]=""; read_text(sta,status,sizeof(status));
            int sf=open(dat,O_RDONLY|O_CLOEXEC); if(sf>=0){ ssize_t n=read(sf,d,sizeof(d)); CLOSE(sf); if(n==512){int temp=-1,hours=-1,rel=-1,pending=-1,unc=-1; for(int o=2;o+12<=362;o+=12){unsigned id=d[o]; uint64_t raw=le48(d+o+5);if(id==5)rel=(int)raw;else if(id==9)hours=(int)raw;else if(id==194||id==190)temp=(int)(raw&255);else if(id==197)pending=(int)raw;else if(id==198)unc=(int)raw;} CLOSE(fd); return fmt(b,"\"health\":\"%s\",\"smart\":{\"Temperature °C\":%d,\"Power-on hours\":%d,\"Reallocated sectors\":%d,\"Pending sectors\":%d,\"Uncorrectable sectors\":%d}",starts(status,"ok")?"Healthy":starts(status,"failing")?"Failing":"Unknown",temp,hours,rel,pending,unc);}} } } }
    CLOSE(fd); return fmt(b,"\"health\":\"Not available\",\"smart\":{}");
}
static int disk_test_status(const char *name, char *label, size_t cap, unsigned *completion) {
    *completion = UINT32_MAX;
    char path[256]; snprintf(path,sizeof(path),"/dev/block/%s",name);
    if(starts(name,"nvme")) { int fd=open(path,O_RDONLY|O_CLOEXEC); if(fd<0){int e=errno;ALOGE("NVMe test status open failed path=%s errno=%d (%s)",path,e,strerror(e));snprintf(label,cap,"Not available");return -1;} unsigned char log[512];int rc=nvme_log(fd,log,6);CLOSE(fd);if(rc<0){snprintf(label,cap,"Not available");return -1;}unsigned op=log[0]&15;*completion=log[4]&15;snprintf(label,cap,"%s",op?"Running":*completion==15?"No test recorded":*completion==0?"Completed":"Completed with error");return 0; }
    char dev[PATH_MAX], target[PATH_MAX];snprintf(dev,sizeof(dev),"/sys/block/%s/device",name);if(!realpath(dev,target)){snprintf(label,cap,"Not available");return -1;}char *last=strrchr(target,'/');if(!last||!last[1]){snprintf(label,cap,"Not available");return -1;}char log_path[PATH_MAX];snprintf(log_path,sizeof(log_path),"/sys/devices/virtual/ata_smart/%s/self_test_log",last+1);int fd=open(log_path,O_RDONLY|O_CLOEXEC);if(fd<0){int e=errno;if(e!=ENOENT)ALOGE("ATA self-test log open failed path=%s errno=%d (%s)",log_path,e,strerror(e));snprintf(label,cap,"Not available over this adapter");return -1;}unsigned char log[512];ssize_t n=read(fd,log,sizeof(log));int e=errno;CLOSE(fd);if(n!=512){if(n<0)ALOGE("ATA self-test log read failed path=%s errno=%d (%s)",log_path,e,strerror(e));snprintf(label,cap,"Not available over this adapter");return -1;}*completion=log[3];snprintf(label,cap,"%s",log[2]==0?"No test recorded":(log[3]&0xf0)==0xf0?"Running":log[3]==0?"Completed":"Completed with error");return 0;
}
static int list_disks(struct buffer *b) {
    DIR *d=opendir("/sys/block"); if(!d){int e=errno; ALOGE("opendir /sys/block failed errno=%d (%s)",e,strerror(e)); return -1;} add(b,"{\"disks\":["); int first=1; struct dirent *de;
    while((de=readdir(d))){const char *n=de->d_name;if(n[0]=='.'||starts(n,"loop")||starts(n,"ram")||starts(n,"zram")||starts(n,"dm-"))continue; char p[PATH_MAX],r[PATH_MAX]; snprintf(p,sizeof(p),"/sys/block/%s",n); if(!realpath(p,r)) {int e=errno;ALOGE("realpath disk=%s errno=%d (%s)",n,e,strerror(e));continue;} if(!first)add(b,","); first=0;
        char q[PATH_MAX],model[256]="",serial[256]="",num[64]; unsigned long long size=0; snprintf(q,sizeof(q),"%s/device/model",p); if(read_text(q,model,sizeof(model))<0){snprintf(q,sizeof(q),"%s/device/name",p);if(read_text(q,model,sizeof(model))<0)snprintf(model,sizeof(model),"%s",n);} snprintf(q,sizeof(q),"%s/device/serial",p);read_text(q,serial,sizeof(serial));snprintf(q,sizeof(q),"%s/size",p);read_num(q,&size);
        add(b,"{\"name\":");quote(b,n);add(b,",\"model\":");quote(b,model);add(b,",\"serialLast4\":");quote(b,strlen(serial)>4?serial+strlen(serial)-4:serial);snprintf(num,sizeof(num),"%llu",size*512ULL);fmt(b,",\"size\":%s,\"transport\":",num);quote(b,trans_name(transport(n,r)));
        snprintf(q,sizeof(q),"%s/queue/rotational",p); unsigned long long x; if(read_num(q,&x)==0)fmt(b,",\"rotational\":%s",x?"true":"false");else add(b,",\"rotational\":null"); snprintf(q,sizeof(q),"%s/removable",p);if(read_num(q,&x)==0)fmt(b,",\"removable\":%s",x?"true":"false");else add(b,",\"removable\":null"); add(b,",\"partitions\":["); DIR *pd=opendir(p);int pf=1;if(pd){struct dirent *pe;while((pe=readdir(pd))){snprintf(q,sizeof(q),"%s/%s/partition",p,pe->d_name); if(access(q,F_OK)!=0)continue;if(!pf)add(b,",");pf=0;add(b,"{\"name\":");quote(b,pe->d_name);add(b,",\"mountPoint\":null,\"filesystem\":null,\"used\":null,\"free\":null}");}closedir(pd);} add(b,"],");health(n,b);char test[64];unsigned completion;disk_test_status(n,test,sizeof(test),&completion);add(b,",\"testStatus\":");quote(b,test);add(b,"}"); }
    closedir(d); return add(b,"]}");
}
static int gpu_usage(struct buffer *b) { DIR*d=opendir("/sys/class/drm"); if(!d){int e=errno;ALOGE("opendir DRM failed errno=%d (%s)",e,strerror(e));return -1;} add(b,"{\"gpus\":[");int first=1;struct dirent*de;while((de=readdir(d))){if(!starts(de->d_name,"card"))continue;const char*s=de->d_name+4;if(!*s)continue;char*end;strtol(s,&end,10);if(*end)continue;char p[PATH_MAX],r[PATH_MAX],v[64]="",id[64]="",busy[64]="",driver[PATH_MAX]="";snprintf(p,sizeof(p),"/sys/class/drm/%s/device",de->d_name);if(!realpath(p,r))continue;snprintf(p,sizeof(p),"%s/vendor",r);read_text(p,v,sizeof(v));snprintf(p,sizeof(p),"%s/device",r);read_text(p,id,sizeof(id));snprintf(p,sizeof(p),"%s/gpu_busy_percent",r);int has=read_text(p,busy,sizeof(busy))==0;char vu[64]="",vt[64]="";snprintf(p,sizeof(p),"%s/mem_info_vram_used",r);int has_vu=read_text(p,vu,sizeof(vu))==0;snprintf(p,sizeof(p),"%s/mem_info_vram_total",r);int has_vt=read_text(p,vt,sizeof(vt))==0;snprintf(p,sizeof(p),"%s/driver",r);char driver_path[PATH_MAX];if(realpath(p,driver_path)){const char*base=strrchr(driver_path,'/');snprintf(driver,sizeof(driver),"%s",base?base+1:driver_path);}if(!first)add(b,",");first=0;add(b,"{\"vendor\":");quote(b,starts(v,"0x")?v+2:v);add(b,",\"device\":");quote(b,starts(id,"0x")?id+2:id);add(b,",\"driver\":");quote(b,driver);add(b,",\"busyPercent\":");if(has)fmt(b,"%s",busy);else add(b,"null");add(b,",\"vramUsed\":");if(has_vu)fmt(b,"%s",vu);else add(b,"null");add(b,",\"vramTotal\":");if(has_vt)fmt(b,"%s",vt);else add(b,"null");add(b,"}");}closedir(d);return add(b,"]}"); }
static int request_disk(const char *args, char *name, size_t cap) { const char *p=strstr(args,"\"disk\""); if(!p) return -1; p=strchr(p,':'); if(!p) return -1; p++; while(*p==' '||*p=='\t')p++; if(*p++!='\"')return -1; size_t i=0; while(*p&&*p!='\"'&&i+1<cap){char c=*p++;if(!((c>='a'&&c<='z')||(c>='0'&&c<='9')||c=='_'||c=='-'))return -1;name[i++]=c;} if(*p!='\"'||i==0)return -1;name[i]=0;return 0; }
static int start_nvme_test(const char *name, struct buffer *b) { char path[256]; snprintf(path,sizeof(path),"/dev/block/%s",name); int fd=open(path,O_RDONLY|O_CLOEXEC); if(fd<0){int e=errno;ALOGE("NVMe self-test disk open failed path=%s errno=%d (%s)",path,e,strerror(e));return fmt(b,"{\"error\":\"NVMe self-test could not open disk\",\"errno\":%d}",e);} struct nvme_admin_cmd c={0};c.opcode=0x14;c.nsid=0xffffffffu;c.cdw10=1;c.timeout_ms=5000;int rc=ioctl(fd,NVME_IOCTL_ADMIN_CMD,&c);int e=errno;CLOSE(fd);if(rc<0){ALOGE("NVMe short self-test start failed disk=%s errno=%d (%s)",name,e,strerror(e));return fmt(b,"{\"error\":\"NVMe self-test could not start\",\"errno\":%d}",e);}return add(b,"{\"message\":\"NVMe short self-test started\"}"); }
static int command(const char *args, char *out, size_t cap, void *ctx) { struct buffer b={0}; const char *cmd=ctx; if(strcmp(cmd,"list_disks")==0) { if(list_disks(&b)<0)goto fail; } else if(strcmp(cmd,"gpu_usage")==0){if(gpu_usage(&b)<0)goto fail;} else if(strcmp(cmd,"start_self_test")==0){ char name[128]=""; if(request_disk(args,name,sizeof(name))<0){free(b.p);snprintf(out,cap,"{\"error\":\"invalid disk argument\"}");return 0;} if(starts(name,"nvme")){if(start_nvme_test(name,&b)<0)goto fail;}else {free(b.p);snprintf(out,cap,"{\"error\":\"ATA self-test is not supported through the read-only SMART interface\"}");return 0;} } else if(strcmp(cmd,"get_test_status")==0){char name[128]="",label[64];unsigned completion;if(request_disk(args,name,sizeof(name))<0){add(&b,"{\"error\":\"invalid disk argument\"}");}else{disk_test_status(name,label,sizeof(label),&completion);add(&b,"{\"testStatus\":");quote(&b,label);if(completion!=UINT32_MAX)fmt(&b,",\"completionCode\":%u",completion);add(&b,"}");}} else {free(b.p);snprintf(out,cap,"{\"error\":\"unknown command\"}");return 0;}
    if(b.n+1>cap){ALOGE("result buffer too small required=%zu capacity=%zu",b.n+1,cap);goto fail;}memcpy(out,b.p,b.n+1);free(b.p);return 0;
fail: free(b.p);snprintf(out,cap,"{\"error\":\"hardware query failed errno=%d\"}",errno);return -1; }
int main(void) { server=matonos_ipc_create("hwinfo"); if(!server||matonos_ipc_register(server,"list_disks",command,"list_disks")||matonos_ipc_register(server,"gpu_usage",command,"gpu_usage")||matonos_ipc_register(server,"start_self_test",command,"start_self_test")||matonos_ipc_register(server,"get_test_status",command,"get_test_status")||matonos_ipc_start(server)){ALOGE("IChannel hwinfo startup failed errno=%d (%s)",errno,strerror(errno));return 1;} for(;;)pause(); }
