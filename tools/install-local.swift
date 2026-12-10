import Darwin

// Both paths are on the same volume. A failed operation leaves the current app in place.
let args = CommandLine.arguments
guard args.count == 4, ["swap", "create"].contains(args[3]) else { exit(2) }
let flags = UInt32(args[3] == "swap" ? RENAME_SWAP : RENAME_EXCL)
if renamex_np(args[1], args[2], flags) != 0 {
    perror("Installation ChatDock")
    exit(1)
}
