# Spec Delta

## Purpose

Defines the interactive two-level task graph workspace where users visually organize major tasks and their subtasks, toggle completion directly on the graph, and navigate or arrange nodes on the canvas.

## ADDED Requirements

### Requirement: Two-level task graph display
The system SHALL render the active board as a two-level directed graph consisting of major task nodes connected by smooth edges to their child subtask nodes, enforcing a maximum depth of two levels.

#### Scenario: Rendering major tasks and subtasks
- **WHEN** the active board contains major tasks with child subtasks
- **THEN** each major task node is displayed with its title, accent color indicator, and completion counter (`completed/total`), connected by visible edges to each of its child subtask nodes

#### Scenario: Subtasks cannot have nested children
- **WHEN** a user interacts with a subtask node
- **THEN** the system does not provide any action to create child tasks beneath that subtask

### Requirement: Direct completion toggling on the graph
The system SHALL allow users to toggle completion directly on subtask nodes, and on major task nodes that have no subtasks, immediately updating node and edge visual states.

#### Scenario: Checking off a subtask
- **WHEN** the user toggles the completion checkbox on an incomplete subtask node
- **THEN** the subtask node transitions to a completed visual state, its incoming edge updates to reflect completion, and its parent major task completion count and progress bar update immediately

#### Scenario: Toggling a major task without subtasks
- **WHEN** a major task has zero subtasks and the user toggles its completion checkbox
- **THEN** the major task transitions between incomplete and completed states without requiring subtasks

#### Scenario: Adding a first subtask transitions major task to derived progress
- **WHEN** a user adds the first subtask under a major task that previously had zero subtasks
- **THEN** the major task completion state becomes derived from its subtasks rather than its standalone checkbox

### Requirement: Manual major task and subtask management
The system SHALL allow users to manually create, rename, and delete major tasks and subtasks within the active board.

#### Scenario: Creating a major task
- **WHEN** the user triggers manual creation of a major task and enters a non-empty title
- **THEN** a new major task node appears on the canvas without overlapping existing nodes and is assigned a theme accent color

#### Scenario: Adding a subtask from a major task node
- **WHEN** the user triggers the add-subtask action on a major task node and enters a non-empty title
- **THEN** a new incomplete subtask node is created, positioned beside the parent major task, and connected to it by an edge

#### Scenario: Editing a task title
- **WHEN** the user edits the title of an existing major task or subtask and confirms a non-empty value
- **THEN** the updated title is displayed immediately on the graph node

#### Scenario: Deleting a subtask
- **WHEN** the user deletes a subtask
- **THEN** that subtask node and its connecting edge are removed and parent progress recalculates immediately

#### Scenario: Deleting a major task
- **WHEN** the user deletes a major task
- **THEN** the major task node along with all of its child subtask nodes and edges are removed from the board

### Requirement: Collapsing and expanding major task branches
The system SHALL allow users to collapse and expand individual major task branches on the canvas while preserving their completion progress.

#### Scenario: Collapsing a major task with subtasks
- **WHEN** the user clicks the collapse toggle on an expanded major task node
- **THEN** its child subtask nodes and connecting edges are hidden from the canvas while the major task card continues displaying its accurate `completed/total` progress and a collapsed indicator

#### Scenario: Expanding a collapsed major task
- **WHEN** the user clicks the expand toggle on a collapsed major task node
- **THEN** all of its child subtask nodes and connecting edges reappear on the canvas

### Requirement: Interactive canvas navigation and layout
The system SHALL support dragging nodes to custom positions, panning and zooming the canvas, fitting the graph to the viewport, and automatically laying out all visible nodes on demand.

#### Scenario: Repositioning a node manually
- **WHEN** the user drags a major task or subtask node to a new position on the canvas
- **THEN** the node stays at the dropped position and connected edges follow smoothly

#### Scenario: Auto-laying out the graph
- **WHEN** the user activates the auto-layout control
- **THEN** all visible major tasks and their subtasks are arranged into a clean, non-overlapping left-to-right hierarchy and the viewport adjusts so the graph is readable

#### Scenario: Zooming, panning, and fitting the view
- **WHEN** the user zooms, pans, or clicks the fit-to-view control
- **THEN** the canvas viewport updates smoothly to reflect the requested zoom level and framing
