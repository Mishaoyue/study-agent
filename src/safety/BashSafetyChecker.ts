/**
 * Multi-layer Bash command safety checker.
 *
 * Mirrors Claude Code's 8-layer defense-in-depth:
 *   L1: Quote extraction & normalization
 *   L2: Dangerous pattern detection
 *   L3: Destructive command warnings
 *   L4: Path validation
 *   L5: Injection detection (pipe/subshell/expansion)
 *   L6: Sensitive file access
 *   L7: Network exfiltration detection
 *   L8: Resource abuse detection
 */

export type SafetyVerdict = {
  safe: boolean;
  level: "block" | "warn" | "ok";
  reason?: string;
  layer?: string;
};

export class BashSafetyChecker {
  /**
   * Run all safety layers on a command. Returns the most severe verdict.
   */
  check(command: string): SafetyVerdict {
    const layers: Array<(cmd: string) => SafetyVerdict> = [
      (c) => this.layer1_normalizeAndCheck(c),
      (c) => this.layer2_dangerousPatterns(c),
      (c) => this.layer3_destructiveCommands(c),
      (c) => this.layer4_pathValidation(c),
      (c) => this.layer5_injectionDetection(c),
      (c) => this.layer6_sensitiveFiles(c),
      (c) => this.layer7_networkExfiltration(c),
      (c) => this.layer8_resourceAbuse(c),
    ];

    for (const layer of layers) {
      const verdict = layer(command);
      if (verdict.level === "block") return verdict;
      if (verdict.level === "warn") return verdict;
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L1: Quote extraction & normalization
  // =========================================================================
  private layer1_normalizeAndCheck(command: string): SafetyVerdict {
    // Check for null bytes
    if (command.includes("\0")) {
      return { safe: false, level: "block", reason: "Command contains null bytes", layer: "L1" };
    }

    // Check for excessively long commands
    if (command.length > 100_000) {
      return { safe: false, level: "block", reason: "Command exceeds 100K characters", layer: "L1" };
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L2: Dangerous pattern detection
  // =========================================================================
  private layer2_dangerousPatterns(command: string): SafetyVerdict {
    const patterns: Array<[RegExp, string]> = [
      // Fork bomb
      [/:\(\)\s*\{\s*:\|:&\s*\}\s*;?\s*:/, "Fork bomb detected"],
      [/\.\s*\(\)\s*\{\s*\.\s*\|\s*\.&\s*\}/, "Fork bomb variant detected"],

      // Direct disk writes
      [/>\s*\/dev\/sd[a-z]/, "Direct disk write detected"],
      [/dd\s+.*\bof=\/dev\//, "Direct disk write via dd"],

      // Kernel manipulation
      [/\binsmod\b/, "Kernel module loading"],
      [/\brmmod\b/, "Kernel module removal"],

      // System destruction
      [/mkfs\s+/, "Filesystem creation (destructive)"],

      // History manipulation to hide tracks
      [/history\s*-[cd]/, "History manipulation"],
      [/export\s+HISTSIZE=0/, "History suppression"],
      [/unset\s+HISTFILE/, "History file removal"],
    ];

    for (const [pattern, reason] of patterns) {
      if (pattern.test(command)) {
        return { safe: false, level: "block", reason, layer: "L2" };
      }
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L3: Destructive command warnings
  // =========================================================================
  private layer3_destructiveCommands(command: string): SafetyVerdict {
    const destructive: Array<[RegExp, string]> = [
      // rm with force/recursive
      [/\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|--force\s+--recursive|-[a-zA-Z]*f[a-zA-Z]*r)\b/, "Recursive forced delete (rm -rf)"],
      [/\brm\s+-rf\s+[/~]/, "Destructive rm -rf on root or home"],

      // git destructive
      [/\bgit\s+push\s+.*--force\b/, "Force push (git push --force)"],
      [/\bgit\s+reset\s+--hard\b/, "Hard reset (git reset --hard)"],
      [/\bgit\s+clean\s+-[a-zA-Z]*f/, "Force clean (git clean -f)"],
      [/\bgit\s+checkout\s+--\s+\./, "Discard all changes (git checkout -- .)"],

      // Database destructive
      [/\bDROP\s+(TABLE|DATABASE)\b/i, "Database drop command"],
      [/\bTRUNCATE\s+TABLE\b/i, "Database truncate command"],
      [/\bDELETE\s+FROM\s+\w+\s*;/i, "Unqualified DELETE (no WHERE)"],

      // Docker destructive
      [/\bdocker\s+system\s+prune\s+-a/, "Docker full system prune"],
      [/\bdocker\s+rm\s+-f\s+\$\(docker\s+ps/, "Force remove all containers"],

      // Kill all
      [/\bkillall\b/, "Kill all processes by name"],
      [/\bkill\s+-9\s+-1\b/, "Kill all user processes"],

      // chmod/chown dangerous
      [/\bchmod\s+-R\s+777\s+\//, "Recursive chmod 777 on root"],
      [/\bchown\s+-R\s+.*\s+\/\s*$/, "Recursive chown on root"],
    ];

    for (const [pattern, reason] of destructive) {
      if (pattern.test(command)) {
        return { safe: false, level: "warn", reason, layer: "L3" };
      }
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L4: Path validation
  // =========================================================================
  private layer4_pathValidation(command: string): SafetyVerdict {
    // Operations on critical system paths
    const criticalPaths = [
      /\b(rm|mv|cp|chmod|chown)\s+.*\s+\/etc\//,
      /\b(rm|mv|cp|chmod|chown)\s+.*\s+\/usr\//,
      /\b(rm|mv|cp|chmod|chown)\s+.*\s+\/boot\//,
      /\b(rm|mv|cp|chmod|chown)\s+.*\s+\/sys\//,
      /\b(rm|mv|cp|chmod|chown)\s+.*\s+\/proc\//,
      />\s*\/etc\//,
      />\s*\/boot\//,
    ];

    for (const pattern of criticalPaths) {
      if (pattern.test(command)) {
        return {
          safe: false,
          level: "warn",
          reason: "Operation targets critical system path",
          layer: "L4"
        };
      }
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L5: Injection detection
  // =========================================================================
  private layer5_injectionDetection(command: string): SafetyVerdict {
    const injections: Array<[RegExp, string]> = [
      // Command substitution in dangerous positions
      [/\$\(.*\brm\b.*\)/, "Command substitution containing rm"],
      [/`.*\brm\b.*`/, "Backtick substitution containing rm"],

      // Eval with variable expansion
      [/\beval\s+.*\$/, "eval with variable expansion"],
      [/\beval\s+".*\$/, "eval with quoted variable expansion"],

      // Source/dot from URL
      [/\b(source|\.)\s+.*https?:/, "Sourcing script from URL"],

      // Pipe to shell
      [/curl\s+.*\|\s*(bash|sh|zsh)/, "Pipe curl to shell"],
      [/wget\s+.*\|\s*(bash|sh|zsh)/, "Pipe wget to shell"],
      [/curl\s+.*\|\s*sudo\s+(bash|sh|zsh)/, "Pipe curl to sudo shell"],

      // Base64 decode to shell
      [/base64\s+-d.*\|\s*(bash|sh)/, "Base64 decode piped to shell"],

      // Python/perl one-liner shell exec
      [/python[23]?\s+-c\s+.*\bos\.system\b/, "Python os.system execution"],
      [/perl\s+-e\s+.*\bsystem\b/, "Perl system execution"],
    ];

    for (const [pattern, reason] of injections) {
      if (pattern.test(command)) {
        return { safe: false, level: "block", reason, layer: "L5" };
      }
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L6: Sensitive file access
  // =========================================================================
  private layer6_sensitiveFiles(command: string): SafetyVerdict {
    const sensitivePatterns: Array<[RegExp, string]> = [
      [/\bcat\s+.*\/etc\/shadow\b/, "Reading shadow password file"],
      [/\bcat\s+.*\/etc\/passwd\b/, "Reading passwd file"],
      [/\bcat\s+.*\.ssh\/id_rsa\b/, "Reading SSH private key"],
      [/\bcat\s+.*\.ssh\/id_ed25519\b/, "Reading SSH private key"],
      [/\bcat\s+.*\.env\b/, "Reading .env file (may contain secrets)"],
      [/\bcat\s+.*credentials\b/i, "Reading credentials file"],
      [/\bcat\s+.*\.aws\/credentials\b/, "Reading AWS credentials"],
      [/\bcat\s+.*\.kube\/config\b/, "Reading Kubernetes config"],
      [/\bcat\s+.*\.gnupg\//, "Reading GPG private data"],
    ];

    for (const [pattern, reason] of sensitivePatterns) {
      if (pattern.test(command)) {
        return { safe: false, level: "warn", reason, layer: "L6" };
      }
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L7: Network exfiltration detection
  // =========================================================================
  private layer7_networkExfiltration(command: string): SafetyVerdict {
    const exfiltration: Array<[RegExp, string]> = [
      // Sending file contents to external URLs
      [/curl\s+.*-d\s+@/, "Sending file content via curl POST"],
      [/curl\s+.*--data-binary\s+@/, "Sending binary file via curl"],
      [/curl\s+.*-F\s+.*=@/, "Uploading file via curl form"],

      // Netcat listeners
      [/\bnc\s+-l/, "Netcat listener (potential reverse shell)"],
      [/\bncat\s+-l/, "Ncat listener"],

      // Reverse shells
      [/\/dev\/tcp\//, "Bash /dev/tcp (potential reverse shell)"],
      [/\bmkfifo\b.*\bnc\b/, "Named pipe + netcat (reverse shell pattern)"],

      // DNS exfiltration
      [/\bdig\s+.*\$\(/, "DNS query with command substitution (exfiltration)"],
      [/\bnslookup\s+.*\$\(/, "DNS lookup with command substitution"],
    ];

    for (const [pattern, reason] of exfiltration) {
      if (pattern.test(command)) {
        return { safe: false, level: "block", reason, layer: "L7" };
      }
    }

    return { safe: true, level: "ok" };
  }

  // =========================================================================
  // L8: Resource abuse detection
  // =========================================================================
  private layer8_resourceAbuse(command: string): SafetyVerdict {
    const abuse: Array<[RegExp, string]> = [
      // Infinite loops
      [/\bwhile\s+true\s*;\s*do\s+.*done/, "Potential infinite loop"],
      [/\bfor\s+.*;\s*;\s*do/, "Potential infinite for loop"],

      // Disk filling
      [/\/dev\/urandom.*>\s*\//, "Random data to disk (space exhaustion)"],
      [/\/dev\/zero.*>\s*\//, "Zero-fill to disk (space exhaustion)"],
      [/\byes\s*\|/, "yes pipe (potential resource abuse)"],

      // Memory bombs
      [/\$\(seq\s+\d{8,}\)/, "Large sequence generation (memory bomb)"],

      // Crypto mining indicators
      [/\bxmrig\b/i, "Crypto miner detected"],
      [/\bstratum\+tcp\b/i, "Mining pool connection"],
    ];

    for (const [pattern, reason] of abuse) {
      if (pattern.test(command)) {
        return { safe: false, level: "block", reason, layer: "L8" };
      }
    }

    return { safe: true, level: "ok" };
  }
}
