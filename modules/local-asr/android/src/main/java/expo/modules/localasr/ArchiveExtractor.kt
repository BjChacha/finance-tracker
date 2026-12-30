package expo.modules.localasr

import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.util.Locale
import java.util.zip.ZipInputStream

/**
 * Streaming native extractor supporting .tar.bz2/.tbz2, .tar, and .zip archives.
 * Guards against path traversal and flattens a single wrapping top-level directory.
 */
internal object ArchiveExtractor {
    private const val BUFFER_SIZE = 64 * 1024

    fun extract(archivePathOrUri: String, destDirOrUri: String) {
        val archiveFile = File(SherpaRecognizer.normalizePath(archivePathOrUri))
        val destDir = File(SherpaRecognizer.normalizePath(destDirOrUri))
        if (!archiveFile.isFile) {
            throw LocalAsrException("extract_failed", "Archive file does not exist: ${archiveFile.absolutePath}")
        }
        if (destDir.exists()) {
            destDir.deleteRecursively()
        }
        if (!destDir.mkdirs()) {
            throw LocalAsrException("extract_failed", "Failed to create destination directory: ${destDir.absolutePath}")
        }

        val lower = archiveFile.name.lowercase(Locale.ROOT)
        try {
            when {
                lower.endsWith(".tar.bz2") || lower.endsWith(".tbz2") || lower.endsWith(".tar.bz2.tmp") -> {
                    extractTarBz2(archiveFile, destDir)
                }
                lower.endsWith(".tar") || lower.endsWith(".tar.tmp") -> {
                    extractTar(archiveFile, destDir)
                }
                lower.endsWith(".zip") || lower.endsWith(".zip.tmp") -> {
                    extractZip(archiveFile, destDir)
                }
                else -> {
                    throw LocalAsrException("unsupported_archive", "Unsupported archive format: ${archiveFile.name}")
                }
            }
            flattenSingleRootDir(destDir)
        } catch (error: LocalAsrException) {
            destDir.deleteRecursively()
            throw error
        } catch (error: Throwable) {
            destDir.deleteRecursively()
            throw LocalAsrException("extract_failed", "Failed to extract archive: ${error.message}", error)
        }
    }

    private fun extractTarBz2(archiveFile: File, destDir: File) {
        BufferedInputStream(FileInputStream(archiveFile), BUFFER_SIZE).use { fileIn ->
            BZip2CompressorInputStream(fileIn).use { bzIn ->
                TarArchiveInputStream(bzIn).use { tarIn ->
                    copyTarEntries(tarIn, destDir)
                }
            }
        }
    }

    private fun extractTar(archiveFile: File, destDir: File) {
        BufferedInputStream(FileInputStream(archiveFile), BUFFER_SIZE).use { fileIn ->
            TarArchiveInputStream(fileIn).use { tarIn ->
                copyTarEntries(tarIn, destDir)
            }
        }
    }

    private fun copyTarEntries(tarIn: TarArchiveInputStream, destDir: File) {
        val canonicalDest = destDir.canonicalPath + File.separator
        val buffer = ByteArray(BUFFER_SIZE)
        var entry = tarIn.nextEntry
        while (entry != null) {
            val outFile = safeResolve(destDir, canonicalDest, entry.name)
            if (entry.isDirectory) {
                outFile.mkdirs()
            } else {
                outFile.parentFile?.mkdirs()
                outFile.outputStream().use { output ->
                    var read = tarIn.read(buffer)
                    while (read != -1) {
                        output.write(buffer, 0, read)
                        read = tarIn.read(buffer)
                    }
                }
            }
            entry = tarIn.nextEntry
        }
    }

    private fun extractZip(archiveFile: File, destDir: File) {
        val canonicalDest = destDir.canonicalPath + File.separator
        val buffer = ByteArray(BUFFER_SIZE)
        BufferedInputStream(FileInputStream(archiveFile), BUFFER_SIZE).use { fileIn ->
            ZipInputStream(fileIn).use { zipIn ->
                var entry = zipIn.nextEntry
                while (entry != null) {
                    val outFile = safeResolve(destDir, canonicalDest, entry.name)
                    if (entry.isDirectory) {
                        outFile.mkdirs()
                    } else {
                        outFile.parentFile?.mkdirs()
                        outFile.outputStream().use { output ->
                            var read = zipIn.read(buffer)
                            while (read != -1) {
                                output.write(buffer, 0, read)
                                read = zipIn.read(buffer)
                            }
                        }
                    }
                    zipIn.closeEntry()
                    entry = zipIn.nextEntry
                }
            }
        }
    }

    private fun safeResolve(destDir: File, canonicalDest: String, entryName: String): File {
        val cleaned = entryName.replace('\\', '/').trimStart('/')
        val resolved = File(destDir, cleaned)
        val canonical = resolved.canonicalPath
        if (canonical != destDir.canonicalPath && !canonical.startsWith(canonicalDest)) {
            throw LocalAsrException("extract_failed", "Blocked unsafe archive entry: $entryName")
        }
        return resolved
    }

    private fun flattenSingleRootDir(destDir: File) {
        val children = destDir.listFiles() ?: return
        if (children.size != 1 || !children[0].isDirectory) return
        val inner = children[0]
        val innerFiles = inner.listFiles() ?: return
        for (item in innerFiles) {
            val target = File(destDir, item.name)
            if (target.exists()) continue
            if (!item.renameTo(target)) {
                item.copyRecursively(target, overwrite = true)
                item.deleteRecursively()
            }
        }
        inner.deleteRecursively()
    }
}
