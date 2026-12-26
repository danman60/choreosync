import { listProjects, createProject, renameProject } from "./projects";
import { listSongs, getSong, setRoutine, setChoices } from "./songs";
import { getDownload, listDownloads, getRecital } from "./cuts";

export const operations = [
  listProjects, createProject, renameProject, listSongs, getSong,
  setRoutine, setChoices, getDownload, listDownloads, getRecital,
];
