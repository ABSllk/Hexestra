import fs from 'fs';
import { z } from 'zod';
import { sessionService } from '../session.service';
import type { AgentToolContext } from './context';
import { createAgentTool } from './contract';
import { resolveArtifactFilePath } from './runner';

const DEFAULT_LIMIT_LINES = 120;
const MAX_LIMIT_LINES = 400;
const MAX_RETURNED_CHARS = 16_000;

export function createArtifactAgentTools({ sessionId }: AgentToolContext) {
  return [
    createAgentTool(
      'artifact_read',
      'Read a line slice or regex/substring filter from a spilled tool output artifact saved under .hexestra/artifacts/.',
      {
        artifactId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).describe('Artifact ID returned by a truncated tool output'),
        offsetLine: z.number().int().min(1).max(1_000_000).optional().describe('1-based starting line number (default 1)'),
        limitLines: z.number().int().min(1).max(MAX_LIMIT_LINES).optional().describe(`Max lines to return (default ${DEFAULT_LIMIT_LINES}, max ${MAX_LIMIT_LINES})`),
        pattern: z.string().min(1).max(200).optional().describe('Optional case-insensitive regex or substring filter'),
      },
      async ({ artifactId, offsetLine = 1, limitLines = DEFAULT_LIMIT_LINES, pattern }) => {
        if (!sessionId) throw new Error('No active engagement');
        const projectPath = sessionService.getSessionPath(sessionId);
        const filePath = resolveArtifactFilePath(projectPath, artifactId);
        if (!fs.existsSync(filePath)) {
          throw new Error(`Artifact ${artifactId} not found`);
        }
        const raw = fs.readFileSync(filePath, 'utf8');
        const lines = raw.split(/\r?\n/);
        const totalLines = lines.length;
        const matcher = pattern ? compileMatcher(pattern) : null;
        const selected: string[] = [];
        let matchedCount = 0;
        let charCount = 0;
        let truncated = false;

        for (let index = offsetLine - 1; index < totalLines; index += 1) {
          const line = lines[index];
          if (matcher && !matcher(line)) continue;
          matchedCount += 1;
          const formatted = `${index + 1}: ${line}`;
          if (selected.length >= limitLines || charCount + formatted.length > MAX_RETURNED_CHARS) {
            truncated = true;
            break;
          }
          selected.push(formatted);
          charCount += formatted.length + 1;
        }

        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              artifactId,
              totalLines,
              totalChars: raw.length,
              offsetLine,
              returnedLines: selected.length,
              ...(matcher ? { matchedLinesSampled: matchedCount } : {}),
              truncated,
              content: selected.join('\n'),
            }),
          }],
        };
      },
      'read',
      { group: 'core', alwaysLoad: true, searchHint: 'read inspect slice grep truncated tool output artifact' },
    ),
  ];
}

function compileMatcher(pattern: string): (line: string) => boolean {
  try {
    const regex = new RegExp(pattern, 'i');
    return (line) => regex.test(line);
  } catch {
    const needle = pattern.toLowerCase();
    return (line) => line.toLowerCase().includes(needle);
  }
}
