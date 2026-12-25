import type { CommandRequest } from '../src/domain/commands';

export class CliParseError extends Error {
  readonly code = 'INVALID_ARGUMENT';
  constructor(message: string) {
    super(message);
    this.name = 'CliParseError';
  }
}

export interface ParsedCli {
  help: boolean;
  json: boolean;
  dataDir?: string;
  command: CommandRequest | null;
}

interface RawFlags {
  json: boolean;
  help: boolean;
  dryRun: boolean;
  confirm: boolean;
  keepStatus: boolean;
  switch: boolean;
  all: boolean;
  dataDir?: string;
  ifRev?: string;
  board?: string;
  toBoard?: string;
  newBoard?: string;
  before?: string;
  after?: string;
  title?: string;
  content?: string;
  range?: string;
  limit?: string;
  completed?: boolean;
  collapsed?: boolean;
}

function parseError(message: string): never {
  throw new CliParseError(message);
}

function parseBooleanFlag(name: string, value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  parseError(`Flag ${name} requires true or false.`);
}

function requireRef(value: string | undefined, label: string): string {
  if (value === undefined || value.trim().length === 0) {
    parseError(`Missing ${label}.`);
  }
  return value.trim();
}

function joinedText(items: string[], label: string): string {
  const text = items.join(' ').trim();
  if (!text) parseError(`Missing ${label}.`);
  return text;
}

const BOOLEAN_FLAGS = new Set([
  '--json',
  '--help',
  '--dry-run',
  '--confirm',
  '--keep-status',
  '--switch',
  '--all'
]);

const VALUE_FLAGS = new Set([
  '--data-dir',
  '--if-rev',
  '--board',
  '--to-board',
  '--new-board',
  '--before',
  '--after',
  '--title',
  '--content',
  '--completed',
  '--collapsed',
  '--range',
  '--limit'
]);

const GLOBAL_FLAGS = new Set(['--json', '--help', '--data-dir']);
const WRITE_FLAGS = ['--if-rev', '--dry-run'];
const DELETE_FLAGS = [...WRITE_FLAGS, '--confirm'];

const ALLOWED_FLAGS_BY_OP: Record<string, ReadonlySet<string>> = {
  status: new Set([]),
  'board.list': new Set([]),
  'board.show': new Set(['--board']),
  'board.create': new Set([...WRITE_FLAGS]),
  'board.rename': new Set([...WRITE_FLAGS, '--board']),
  'board.switch': new Set([...WRITE_FLAGS, '--board']),
  'board.archive': new Set([...WRITE_FLAGS, '--board']),
  'board.unarchive': new Set([...WRITE_FLAGS, '--board', '--switch']),
  'board.copy': new Set([...WRITE_FLAGS, '--board', '--to-board', '--new-board', '--keep-status']),
  'board.delete': new Set([...DELETE_FLAGS, '--board']),
  'task.list': new Set(['--board']),
  'task.show': new Set(['--board']),
  'task.add': new Set([...WRITE_FLAGS, '--board', '--title']),
  'task.update': new Set([...WRITE_FLAGS, '--board', '--title', '--completed', '--collapsed']),
  'task.toggle': new Set([...WRITE_FLAGS, '--board']),
  'task.collapse': new Set([...WRITE_FLAGS, '--board', '--collapsed']),
  'task.reorder': new Set([...WRITE_FLAGS, '--board', '--before', '--after']),
  'task.copy': new Set([...WRITE_FLAGS, '--board', '--to-board', '--new-board', '--keep-status']),
  'task.archive': new Set([...WRITE_FLAGS, '--board']),
  'task.unarchive': new Set([...WRITE_FLAGS, '--board']),
  'task.archived': new Set(['--board', '--all']),
  'task.archived.delete': new Set([...DELETE_FLAGS, '--board']),
  'task.delete': new Set([...DELETE_FLAGS, '--board']),
  'daily.show': new Set([]),
  'daily.history': new Set(['--limit']),
  'daily.stats': new Set(['--range']),
  'sub.add': new Set([...WRITE_FLAGS, '--board', '--title']),
  'sub.update': new Set([...WRITE_FLAGS, '--board', '--title', '--completed']),
  'sub.toggle': new Set([...WRITE_FLAGS, '--board']),
  'sub.reorder': new Set([...WRITE_FLAGS, '--board', '--before', '--after']),
  'sub.delete': new Set([...DELETE_FLAGS, '--board']),
  'idea.list': new Set([]),
  'idea.add': new Set([...WRITE_FLAGS, '--content']),
  'idea.update': new Set([...WRITE_FLAGS, '--content']),
  'idea.promote': new Set([...WRITE_FLAGS, '--board']),
  'idea.delete': new Set([...DELETE_FLAGS]),
  'layout.auto': new Set([...WRITE_FLAGS, '--board']),
  'snapshot.list': new Set([]),
  'snapshot.restore': new Set([...WRITE_FLAGS]),
  undo: new Set([...WRITE_FLAGS, '--confirm'])
};

export function parseCliArgs(argv: string[]): ParsedCli {
  const flags: RawFlags = {
    json: false,
    help: false,
    dryRun: false,
    confirm: false,
    keepStatus: false,
    switch: false,
    all: false
  };
  const seenFlags = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token === '-h') {
      flags.help = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eqIndex = token.indexOf('=');
      const name = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
      const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

      if (BOOLEAN_FLAGS.has(name)) {
        if (inlineValue !== undefined) {
          parseError(`Flag ${name} does not take a value.`);
        }
        seenFlags.add(name);
        switch (name) {
          case '--json':
            flags.json = true;
            break;
          case '--help':
            flags.help = true;
            break;
          case '--dry-run':
            flags.dryRun = true;
            break;
          case '--confirm':
            flags.confirm = true;
            break;
          case '--keep-status':
            flags.keepStatus = true;
            break;
          case '--switch':
            flags.switch = true;
            break;
          case '--all':
            flags.all = true;
            break;
        }
        continue;
      }

      if (!VALUE_FLAGS.has(name)) {
        parseError(`Unknown option: ${name}`);
      }
      seenFlags.add(name);

      let value = inlineValue;
      if (value === undefined) {
        if (i + 1 >= argv.length) {
          parseError(`Flag ${name} requires a value.`);
        }
        value = argv[++i];
      }

      switch (name) {
        case '--data-dir':
          if (!value.trim()) parseError('--data-dir requires a non-empty path.');
          flags.dataDir = value;
          break;
        case '--if-rev':
          if (!value.trim()) parseError('--if-rev requires a non-empty revision.');
          flags.ifRev = value.trim();
          break;
        case '--board':
          flags.board = value;
          break;
        case '--to-board':
          flags.toBoard = value;
          break;
        case '--new-board':
          flags.newBoard = value;
          break;
        case '--before':
          flags.before = value;
          break;
        case '--after':
          flags.after = value;
          break;
        case '--title':
          flags.title = value;
          break;
        case '--content':
          flags.content = value;
          break;
        case '--completed':
          flags.completed = parseBooleanFlag(name, value);
          break;
        case '--collapsed':
          flags.collapsed = parseBooleanFlag(name, value);
          break;
        case '--range':
          flags.range = value;
          break;
        case '--limit':
          flags.limit = value;
          break;
      }
      continue;
    }

    if (token.startsWith('-') && token !== '-') {
      parseError(`Unknown option: ${token}`);
    }
    positionals.push(token);
  }

  if (flags.help || positionals[0] === 'help') {
    return {
      help: true,
      json: flags.json,
      ...(flags.dataDir ? { dataDir: flags.dataDir } : {}),
      command: null
    };
  }

  if (positionals.length === 0) {
    parseError('No command specified. Run with --help to see usage.');
  }

  const [cmd, ...rest] = positionals;
  const params: Record<string, unknown> = {};
  let op = '';

  const setBoardFlag = (): void => {
    if (flags.board !== undefined) {
      params.board = requireRef(flags.board, '--board value');
    }
  };

  const takeBoardRef = (args: string[], required: boolean): void => {
    if (args.length > 1) {
      parseError(`Unexpected arguments: ${args.slice(1).join(' ')}`);
    }
    if (args.length > 0 && flags.board !== undefined) {
      parseError('Specify the board either as a positional argument or with --board, not both.');
    }
    const ref = args[0] ?? flags.board;
    if (ref === undefined) {
      if (required) parseError('Missing board reference.');
      return;
    }
    params.board = requireRef(ref, 'board reference');
  };

  const requireExactArgs = (args: string[], count: number, usage: string): void => {
    if (args.length !== count) {
      parseError(`Usage: ${usage}`);
    }
  };

  const copyTargetFlags = (commandLabel: string): void => {
    const hasTo = flags.toBoard !== undefined;
    const hasNew = flags.newBoard !== undefined;
    if (hasTo === hasNew) {
      parseError(
        `${commandLabel} requires exactly one of --to-board <boardRef> or --new-board <name>.`
      );
    }
    if (hasTo) {
      params.targetBoard = requireRef(flags.toBoard, '--to-board value');
    } else {
      params.newBoardName = requireRef(flags.newBoard, '--new-board value');
    }
    if (flags.keepStatus) params.keepStatus = true;
  };

  const beforeAfterFlags = (commandLabel: string): void => {
    const hasBefore = flags.before !== undefined;
    const hasAfter = flags.after !== undefined;
    if (hasBefore === hasAfter) {
      parseError(
        `${commandLabel} requires exactly one of --before <ref> or --after <ref>.`
      );
    }
    if (hasBefore) {
      params.before = requireRef(flags.before, '--before value');
    } else {
      params.after = requireRef(flags.after, '--after value');
    }
  };

  switch (cmd) {
    case 'status':
    case 'info': {
      if (rest.length > 0) parseError(`Unexpected argument: ${rest[0]}`);
      op = 'status';
      break;
    }

    case 'board': {
      const action = rest[0];
      const args = rest.slice(1);
      if (!action) {
        parseError(
          'Missing board subcommand (list/show/create/rename/switch/archive/unarchive/copy/delete).'
        );
      }
      switch (action) {
        case 'list':
          if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
          op = 'board.list';
          break;
        case 'show':
          takeBoardRef(args, false);
          op = 'board.show';
          break;
        case 'create': {
          const name = joinedText(args, 'board name');
          params.name = name;
          op = 'board.create';
          break;
        }
        case 'rename': {
          if (flags.board !== undefined) {
            if (args.length < 1) parseError('Usage: board rename <boardRef> <newName>');
            params.board = requireRef(flags.board, '--board value');
            params.name = joinedText(args, 'new board name');
          } else {
            if (args.length < 2) parseError('Usage: board rename <boardRef> <newName>');
            params.board = requireRef(args[0], 'board reference');
            params.name = joinedText(args.slice(1), 'new board name');
          }
          op = 'board.rename';
          break;
        }
        case 'switch':
          takeBoardRef(args, true);
          op = 'board.switch';
          break;
        case 'archive':
          takeBoardRef(args, true);
          op = 'board.archive';
          break;
        case 'unarchive':
          takeBoardRef(args, true);
          if (flags.switch) params.switch = true;
          op = 'board.unarchive';
          break;
        case 'copy': {
          if (args.length > 1) parseError(`Unexpected argument: ${args[1]}`);
          if (args.length > 0 && flags.board !== undefined) {
            parseError(
              'Specify the source board either as a positional argument or with --board, not both.'
            );
          }
          const source = args[0] ?? flags.board;
          if (source !== undefined) params.board = requireRef(source, 'source board');
          copyTargetFlags('board copy');
          op = 'board.copy';
          break;
        }
        case 'delete':
          takeBoardRef(args, true);
          op = 'board.delete';
          break;
        default:
          parseError(`Unknown board subcommand: ${action}`);
      }
      break;
    }

    case 'task': {
      const action = rest[0];
      const args = rest.slice(1);
      if (!action) {
        parseError(
          'Missing task subcommand (list/show/add/update/toggle/collapse/reorder/copy/delete).'
        );
      }
      switch (action) {
        case 'list':
          if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
          setBoardFlag();
          op = 'task.list';
          break;
        case 'show':
          requireExactArgs(args, 1, 'task show <taskRef> [--board <ref>]');
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          op = 'task.show';
          break;
        case 'add': {
          if (args.length > 0 && flags.title !== undefined) {
            parseError('Specify the task title either positionally or with --title, not both.');
          }
          params.title =
            args.length > 0
              ? joinedText(args, 'task title')
              : requireRef(flags.title, '--title value');
          setBoardFlag();
          op = 'task.add';
          break;
        }
        case 'update': {
          requireExactArgs(
            args,
            1,
            'task update <taskRef> [--title <title>] [--completed <true|false>] [--collapsed <true|false>] [--board <ref>]'
          );
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          let hasField = false;
          if (flags.title !== undefined) {
            params.title = requireRef(flags.title, '--title value');
            hasField = true;
          }
          if (flags.completed !== undefined) {
            params.completed = flags.completed;
            hasField = true;
          }
          if (flags.collapsed !== undefined) {
            params.collapsed = flags.collapsed;
            hasField = true;
          }
          if (!hasField) {
            parseError('task update requires --title, --completed and/or --collapsed.');
          }
          op = 'task.update';
          break;
        }
        case 'toggle':
          requireExactArgs(args, 1, 'task toggle <taskRef> [--board <ref>]');
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          op = 'task.toggle';
          break;
        case 'collapse':
          requireExactArgs(
            args,
            1,
            'task collapse <taskRef> [--collapsed <true|false>] [--board <ref>]'
          );
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          if (flags.collapsed !== undefined) params.collapsed = flags.collapsed;
          op = 'task.collapse';
          break;
        case 'reorder':
          requireExactArgs(
            args,
            1,
            'task reorder <taskRef> (--before <taskRef> | --after <taskRef>) [--board <ref>]'
          );
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          beforeAfterFlags('task reorder');
          op = 'task.reorder';
          break;
        case 'copy': {
          if (args.length === 0) parseError('Missing task reference(s) to copy.');
          params.tasks = args.map((ref) => requireRef(ref, 'task reference'));
          setBoardFlag();
          copyTargetFlags('task copy');
          op = 'task.copy';
          break;
        }
        case 'archive':
          requireExactArgs(args, 1, 'task archive <taskRef> [--board <ref>]');
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          op = 'task.archive';
          break;
        case 'unarchive':
          requireExactArgs(args, 1, 'task unarchive <taskRef> [--board <ref>]');
          params.task = requireRef(args[0], 'archived task reference');
          setBoardFlag();
          op = 'task.unarchive';
          break;
        case 'archived':
          if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
          if (flags.all && flags.board !== undefined) {
            parseError('Specify either --board or --all for task archived, not both.');
          }
          if (flags.all) params.all = true;
          else setBoardFlag();
          op = 'task.archived';
          break;
        case 'archived-delete':
          requireExactArgs(args, 1, 'task archived-delete <taskRef> [--board <ref>] --confirm');
          params.task = requireRef(args[0], 'archived task reference');
          setBoardFlag();
          op = 'task.archived.delete';
          break;
        case 'delete':
          requireExactArgs(args, 1, 'task delete <taskRef> [--board <ref>] --confirm');
          params.task = requireRef(args[0], 'task reference');
          setBoardFlag();
          op = 'task.delete';
          break;
        default:
          parseError(`Unknown task subcommand: ${action}`);
      }
      break;
    }

    case 'sub': {
      const action = rest[0];
      const args = rest.slice(1);
      if (!action) {
        parseError('Missing sub subcommand (add/update/toggle/reorder/delete).');
      }
      switch (action) {
        case 'add': {
          if (args.length < 1) {
            parseError('Usage: sub add <taskRef> <title> [--board <ref>]');
          }
          params.task = requireRef(args[0], 'task reference');
          if (args.length > 1 && flags.title !== undefined) {
            parseError('Specify the subtask title either positionally or with --title, not both.');
          }
          params.title =
            args.length > 1
              ? joinedText(args.slice(1), 'subtask title')
              : requireRef(flags.title, '--title value');
          setBoardFlag();
          op = 'sub.add';
          break;
        }
        case 'update': {
          requireExactArgs(
            args,
            2,
            'sub update <taskRef> <subRef> [--title <title>] [--completed <true|false>] [--board <ref>]'
          );
          params.task = requireRef(args[0], 'task reference');
          params.sub = requireRef(args[1], 'subtask reference');
          setBoardFlag();
          let hasField = false;
          if (flags.title !== undefined) {
            params.title = requireRef(flags.title, '--title value');
            hasField = true;
          }
          if (flags.completed !== undefined) {
            params.completed = flags.completed;
            hasField = true;
          }
          if (!hasField) {
            parseError('sub update requires --title and/or --completed.');
          }
          op = 'sub.update';
          break;
        }
        case 'toggle':
          requireExactArgs(args, 2, 'sub toggle <taskRef> <subRef> [--board <ref>]');
          params.task = requireRef(args[0], 'task reference');
          params.sub = requireRef(args[1], 'subtask reference');
          setBoardFlag();
          op = 'sub.toggle';
          break;
        case 'reorder':
          requireExactArgs(
            args,
            2,
            'sub reorder <taskRef> <subRef> (--before <subRef> | --after <subRef>) [--board <ref>]'
          );
          params.task = requireRef(args[0], 'task reference');
          params.sub = requireRef(args[1], 'subtask reference');
          setBoardFlag();
          beforeAfterFlags('sub reorder');
          op = 'sub.reorder';
          break;
        case 'delete':
          requireExactArgs(
            args,
            2,
            'sub delete <taskRef> <subRef> [--board <ref>] --confirm'
          );
          params.task = requireRef(args[0], 'task reference');
          params.sub = requireRef(args[1], 'subtask reference');
          setBoardFlag();
          op = 'sub.delete';
          break;
        default:
          parseError(`Unknown sub subcommand: ${action}`);
      }
      break;
    }

    case 'idea': {
      const action = rest[0];
      const args = rest.slice(1);
      if (!action) {
        parseError('Missing idea subcommand (list/add/update/promote/delete).');
      }
      switch (action) {
        case 'list':
          if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
          op = 'idea.list';
          break;
        case 'add':
          if (args.length > 0 && flags.content !== undefined) {
            parseError('Specify idea content either positionally or with --content, not both.');
          }
          params.content =
            args.length > 0
              ? joinedText(args, 'idea content')
              : requireRef(flags.content, '--content value');
          op = 'idea.add';
          break;
        case 'update': {
          if (args.length === 0) parseError('Usage: idea update <ideaRef> <content>');
          params.idea = requireRef(args[0], 'idea reference');
          if (args.length > 1 && flags.content !== undefined) {
            parseError('Specify idea content either positionally or with --content, not both.');
          }
          params.content =
            args.length > 1
              ? joinedText(args.slice(1), 'idea content')
              : requireRef(flags.content, '--content value');
          op = 'idea.update';
          break;
        }
        case 'promote':
          requireExactArgs(args, 1, 'idea promote <ideaRef> [--board <ref>]');
          params.idea = requireRef(args[0], 'idea reference');
          setBoardFlag();
          op = 'idea.promote';
          break;
        case 'delete':
          requireExactArgs(args, 1, 'idea delete <ideaRef> --confirm');
          params.idea = requireRef(args[0], 'idea reference');
          op = 'idea.delete';
          break;
        default:
          parseError(`Unknown idea subcommand: ${action}`);
      }
      break;
    }

    case 'daily': {
      const action = rest[0];
      const args = rest.slice(1);
      if (!action) {
        parseError('Missing daily subcommand (show/history/stats).');
      }
      switch (action) {
        case 'show':
          if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
          op = 'daily.show';
          break;
        case 'history':
          if (args.length > 1) {
            parseError('Usage: daily history [<YYYY-MM-DD>] [--limit <N>]');
          }
          if (args.length === 1) {
            params.date = requireRef(args[0], 'date (YYYY-MM-DD)');
          }
          if (flags.limit !== undefined) {
            const parsedLimit = Number(flags.limit);
            if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
              parseError('--limit must be a positive integer.');
            }
            params.limit = parsedLimit;
          }
          op = 'daily.history';
          break;
        case 'stats':
          if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
          if (flags.range !== undefined) {
            const r = flags.range.trim().toLowerCase();
            if (r !== '7d' && r !== '30d' && r !== 'all') {
              parseError('--range must be one of: 7d, 30d, all.');
            }
            params.range = r;
          }
          op = 'daily.stats';
          break;
        default:
          parseError(`Unknown daily subcommand: ${action}`);
      }
      break;
    }

    case 'layout': {
      const action = rest[0];
      const args = rest.slice(1);
      if (action !== 'auto') parseError('Usage: layout auto [--board <ref>]');
      if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
      setBoardFlag();
      op = 'layout.auto';
      break;
    }

    case 'snapshot': {
      const action = rest[0];
      const args = rest.slice(1);
      if (action === 'list') {
        if (args.length > 0) parseError(`Unexpected argument: ${args[0]}`);
        op = 'snapshot.list';
      } else if (action === 'restore') {
        requireExactArgs(args, 1, 'snapshot restore <snapshotId>');
        params.id = requireRef(args[0], 'snapshot id');
        op = 'snapshot.restore';
      } else {
        parseError('Usage: snapshot list | snapshot restore <snapshotId>');
      }
      break;
    }

    case 'undo': {
      if (rest.length > 0) parseError(`Unexpected argument: ${rest[0]}`);
      op = 'undo';
      break;
    }

    default:
      parseError(`Unknown command: ${cmd}`);
  }

  const allowedFlags = ALLOWED_FLAGS_BY_OP[op] ?? new Set<string>();
  for (const flag of seenFlags) {
    if (GLOBAL_FLAGS.has(flag) || allowedFlags.has(flag)) continue;
    parseError(`Option ${flag} is not valid for "${op}".`);
  }

  const command: CommandRequest = { op, params };
  if (flags.ifRev !== undefined) command.ifRev = flags.ifRev;
  if (flags.dryRun) command.dryRun = true;
  if (flags.confirm) command.confirm = true;

  return {
    help: false,
    json: flags.json,
    ...(flags.dataDir ? { dataDir: flags.dataDir } : {}),
    command
  };
}

export function getCliUsage(): string {
  return `TODOGraph CLI - AI-Agent friendly workspace control

Usage:
  todograph.exe <command> [options]

Commands:
  status | info
  board list
  board show [boardRef]
  board create <name>
  board rename <boardRef> <newName>
  board switch <boardRef>
  board archive <boardRef>
  board unarchive <boardRef> [--switch]
  board copy [boardRef] (--to-board <boardRef> | --new-board <name>) [--keep-status]
  board delete <boardRef> --confirm
  task list [--board <ref>]
  task show <taskRef> [--board <ref>]
  task add <title> [--board <ref>]
  task update <taskRef> [--title <title>] [--completed <true|false>] [--collapsed <true|false>] [--board <ref>]
  task toggle <taskRef> [--board <ref>]
  task collapse <taskRef> [--collapsed <true|false>] [--board <ref>]
  task reorder <taskRef> (--before <taskRef> | --after <taskRef>) [--board <ref>]
  task copy <taskRef>... (--to-board <boardRef> | --new-board <name>) [--board <sourceBoard>] [--keep-status]
  task archive <taskRef> [--board <ref>]
  task unarchive <taskRef> [--board <ref>]
  task archived [--board <ref> | --all]
  task archived-delete <taskRef> [--board <ref>] --confirm
  task delete <taskRef> [--board <ref>] --confirm
  daily show
  daily history [<YYYY-MM-DD>] [--limit <N>]
  daily stats [--range 7d|30d|all]
  sub add <taskRef> <title...> [--board <ref>]
  sub update <taskRef> <subRef> [--title <title>] [--completed <true|false>] [--board <ref>]
  sub toggle <taskRef> <subRef> [--board <ref>]
  sub reorder <taskRef> <subRef> (--before <subRef> | --after <subRef>) [--board <ref>]
  sub delete <taskRef> <subRef> [--board <ref>] --confirm
  idea list
  idea add <content...>
  idea update <ideaRef> <content...>
  idea promote <ideaRef> [--board <ref>]
  idea delete <ideaRef> --confirm
  layout auto [--board <ref>]
  snapshot list
  snapshot restore <snapshotId>
  undo [--confirm]

Global options:
  --json               Emit one structured JSON envelope
  --data-dir <path>    Target this workspace data directory directly
  --if-rev <rev>       Reject writes unless the current revision matches
  --dry-run            Compute a write without persisting it
  --confirm            Required for delete commands, and for undo when it would discard newer saved changes
  --keep-status        Preserve completion states when copying
  --help, -h           Show this help

Entity references (<boardRef>/<taskRef>/<subRef>/<ideaRef>) resolve by exact ID,
then exact name/title, then unique case-insensitive name/title. Ambiguous names
fail with all matching candidates instead of guessing.

Environment:
  TODOGRAPH_USER_DATA_DIR  Overrides the TODOGraph config root (same as desktop)

Exit codes:
  0 success
  1 unexpected/IO/validation error
  2 invalid arguments or ambiguous target
  3 target or snapshot not found
  4 safety guard blocked (missing --confirm, last active board, ...)
  5 concurrency conflict (--if-rev mismatch or workspace lock timeout)
`;
}