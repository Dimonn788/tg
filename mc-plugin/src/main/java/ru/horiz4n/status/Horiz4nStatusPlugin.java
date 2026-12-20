package ru.horiz4n.status;

import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.OperatingSystemMXBean;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.List;
import java.util.Locale;

/**
 * Horiz4nStatus — tiny telemetry plugin for the Horiz4nSMP website.
 * Adds one console/RCON command: hstats. It prints a single JSON line with
 * TPS, MSPT, CPU load, RAM usage and disk usage of the server folder.
 */
public final class Horiz4nStatusPlugin extends JavaPlugin implements CommandExecutor {
    private static final double USER_HZ = 100.0;

    private long lastCpuTicks = -1L;
    private long lastCpuNanos = 0L;

    private volatile long diskUsedBytes = 0L;
    private Path serverRoot;
    private double diskLimitGb = 75.0;

    @Override
    public void onEnable() {
        if (getCommand("hstats") == null) {
            getLogger().severe("Command 'hstats' is missing from plugin.yml");
            return;
        }

        saveDefaultConfig();
        diskLimitGb = Math.max(0.1, getConfig().getDouble("disk-limit-gb", 75.0));
        long refreshSeconds = Math.max(10L, getConfig().getLong("disk-refresh-seconds", 60L));

        // The server folder is what the hosting panel counts as disk usage (worlds, plugins, logs, etc.).
        // It is scanned asynchronously so the main server thread never freezes on a large world.
        serverRoot = getServer().getWorldContainer().toPath().toAbsolutePath().normalize();
        getServer().getScheduler().runTaskTimerAsynchronously(
            this,
            this::refreshDiskUsage,
            1L,
            refreshSeconds * 20L
        );

        getCommand("hstats").setExecutor(this);
        getLogger().info("Horiz4nStatus enabled: RCON command 'hstats' is ready (disk limit: "
            + String.format(Locale.ROOT, "%.1f", diskLimitGb) + " GB).");
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (!command.getName().equalsIgnoreCase("hstats")) {
            return false;
        }

        try {
            double[] tps = getServer().getTPS();
            double mspt = getServer().getAverageTickTime();
            double cpuPercent = sampleCpuPercent();
            double[] ram = readRamMb();
            double[] disk = readDiskMb();

            String json = String.format(
                Locale.ROOT,
                "{\"tps1\":%.2f,\"tps5\":%.2f,\"tps15\":%.2f,\"mspt\":%.2f,\"cpu\":%.1f,\"ramUsed\":%.1f,\"ramTotal\":%.1f,\"diskUsed\":%.1f,\"diskTotal\":%.1f}",
                clamp(tps.length > 0 ? tps[0] : 0.0, 0.0, 20.0),
                clamp(tps.length > 1 ? tps[1] : 0.0, 0.0, 20.0),
                clamp(tps.length > 2 ? tps[2] : 0.0, 0.0, 20.0),
                Math.max(0.0, mspt),
                cpuPercent,
                ram[0],
                ram[1],
                disk[0],
                disk[1]
            );
            sender.sendMessage(json);
        } catch (Exception exception) {
            getLogger().warning("Failed to collect stats: " + exception.getMessage());
            sender.sendMessage("{\"error\":\"stats_failed\"}");
        }
        return true;
    }

    private static double clamp(double value, double min, double max) {
        if (!Double.isFinite(value)) return min;
        return Math.min(max, Math.max(min, value));
    }

    // ----- CPU -------------------------------------------------------------

    private double sampleCpuPercent() {
        int cores = Math.max(1, Runtime.getRuntime().availableProcessors());
        long now = System.nanoTime();
        long ticks = readProcCpuTicks();

        if (ticks >= 0) {
            if (lastCpuTicks >= 0 && ticks >= lastCpuTicks && now > lastCpuNanos) {
                double elapsedSeconds = (now - lastCpuNanos) / 1_000_000_000.0;
                double usedCores = ((ticks - lastCpuTicks) / USER_HZ) / elapsedSeconds;
                lastCpuTicks = ticks;
                lastCpuNanos = now;
                return clamp((usedCores / cores) * 100.0, 0.0, 100.0);
            }
            lastCpuTicks = ticks;
            lastCpuNanos = now;
        }

        double fallback = readMxBeanCpuLoad();
        return fallback >= 0.0 ? clamp(fallback * 100.0, 0.0, 100.0) : 0.0;
    }

    private static long readProcCpuTicks() {
        try {
            String stat = Files.readString(Paths.get("/proc/self/stat"), StandardCharsets.UTF_8);
            int closeParen = stat.lastIndexOf(')');
            if (closeParen < 0) return -1L;
            String[] fields = stat.substring(closeParen + 2).trim().split("\\s+");
            // After the comm field, fields[0] is state (field 3).
            // utime is field 14 (index 11), stime is field 15 (index 12).
            return Long.parseLong(fields[11]) + Long.parseLong(fields[12]);
        } catch (Exception ignored) {
            return -1L;
        }
    }

    private static double readMxBeanCpuLoad() {
        try {
            OperatingSystemMXBean os = ManagementFactory.getOperatingSystemMXBean();
            if (os instanceof com.sun.management.OperatingSystemMXBean sunOs) {
                double load = sunOs.getProcessCpuLoad();
                return load >= 0.0 ? load : -1.0;
            }
        } catch (Throwable ignored) {
            // Not available on this JVM.
        }
        return -1.0;
    }

    // ----- RAM -------------------------------------------------------------

    private double[] readRamMb() {
        Runtime runtime = Runtime.getRuntime();
        long rssKb = readProcStatusKb("VmRSS:");
        long usedBytes = rssKb > 0 ? rssKb * 1024L : Math.max(0L, runtime.totalMemory() - runtime.freeMemory());

        long cgroupLimit = readCgroupLimitBytes();
        long totalBytes = cgroupLimit > 0 ? cgroupLimit : runtime.maxMemory();
        if (totalBytes < usedBytes) totalBytes = usedBytes;
        if (totalBytes <= 0) totalBytes = 1L;

        return new double[] { usedBytes / 1048576.0, totalBytes / 1048576.0 };
    }

    private static long readProcStatusKb(String key) {
        try {
            List<String> lines = Files.readAllLines(Paths.get("/proc/self/status"), StandardCharsets.UTF_8);
            for (String line : lines) {
                if (line.startsWith(key)) {
                    String[] parts = line.substring(key.length()).trim().split("\\s+");
                    if (parts.length > 0) return Long.parseLong(parts[0]);
                }
            }
        } catch (Exception ignored) {
            // Not Linux or /proc is unavailable.
        }
        return -1L;
    }

    private static long readCgroupLimitBytes() {
        long limit = readLongFile("/sys/fs/cgroup/memory.max");
        if (limit > 0 && limit < (1L << 50)) return limit;
        limit = readLongFile("/sys/fs/cgroup/memory/memory.limit_in_bytes");
        if (limit > 0 && limit < (1L << 50)) return limit;
        return -1L;
    }

    private static long readLongFile(String path) {
        try {
            String value = Files.readString(Paths.get(path), StandardCharsets.UTF_8).trim();
            if (value.isEmpty() || value.equalsIgnoreCase("max")) return -1L;
            return Long.parseLong(value);
        } catch (Exception ignored) {
            return -1L;
        }
    }

    // ----- Disk ------------------------------------------------------------

    /**
     * Sums sizes of all regular files inside the server folder (/home/container on Pterodactyl-like
     * hostings). Symlinks are not followed, unreadable entries are skipped.
     */
    private void refreshDiskUsage() {
        Path root = serverRoot;
        if (root == null) return;

        try {
            final long[] total = { 0L };
            Files.walkFileTree(root, new SimpleFileVisitor<Path>() {
                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                    if (attrs.isRegularFile()) {
                        total[0] += attrs.size();
                    }
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult visitFileFailed(Path file, IOException exception) {
                    return FileVisitResult.CONTINUE;
                }
            });
            diskUsedBytes = total[0];
        } catch (Exception exception) {
            getLogger().warning("Failed to calculate server folder size: " + exception.getMessage());
        }
    }

    private double[] readDiskMb() {
        double usedMb = diskUsedBytes / 1048576.0;
        double totalMb = diskLimitGb * 1024.0;
        return new double[] { usedMb, totalMb };
    }
}
