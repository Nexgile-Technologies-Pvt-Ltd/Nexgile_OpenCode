{{- define "agents.name" -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" }}
{{- end }}

{{- define "agents.selector" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "agents.labels" -}}
{{ include "agents.selector" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: nexgile-agents
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end }}

{{- define "agents.image" -}}
{{- $image := .Values.image }}
{{- $repository := required "image.repository is missing: the address of the image, from the list of images of the release or in your own registry." $image.repository }}
{{- if $image.digest }}{{ $repository }}@{{ $image.digest }}
{{- else }}{{ $repository }}:{{ required "image.digest is missing: \"sha256:…\" from the list of images of the release. For a trial, image.tag is enough." $image.tag }}
{{- end }}
{{- end }}

{{- /* The sealed boxes have an image of their own, and a service with a name of its own */ -}}
{{- define "agents.boxImage" -}}
{{- $image := .Values.boxes.image }}
{{- $repository := required "boxes.image.repository is missing: the address of the image \"agent-box\", from the list of images of the release or in your own registry." $image.repository }}
{{- if $image.digest }}{{ $repository }}@{{ $image.digest }}
{{- else }}{{ $repository }}:{{ required "boxes.image.digest is missing: \"sha256:…\" from the list of images of the release. For a trial, boxes.image.tag is enough." $image.tag }}
{{- end }}
{{- end }}

{{- /* The boxes with a browser are made by the same service, from an image of their own */ -}}
{{- define "agents.browserImage" -}}
{{- $image := .Values.browser.image }}
{{- $repository := required "browser.image.repository is missing: the address of the image \"agent-browser\", from the list of images of the release or in your own registry." $image.repository }}
{{- if $image.digest }}{{ $repository }}@{{ $image.digest }}
{{- else }}{{ $repository }}:{{ required "browser.image.digest is missing: \"sha256:…\" from the list of images of the release. For a trial, browser.image.tag is enough." $image.tag }}
{{- end }}
{{- end }}

{{- /* The images of the workbenches, by their names. One without a repository is not offered to agents */ -}}
{{- define "agents.workbenchImages" -}}
{{- $images := dict }}
{{- range $name, $image := .Values.workbenches.images }}
{{- if $image.repository }}
{{- if $image.digest }}
{{- $_ := set $images $name (printf "%s@%s" $image.repository $image.digest) }}
{{- else }}
{{- $_ := set $images $name (printf "%s:%s" $image.repository (required (printf "workbenches.images.%s.digest is missing: \"sha256:…\" from the list of images of the release. For a trial, workbenches.images.%s.tag is enough." $name $name) $image.tag)) }}
{{- end }}
{{- end }}
{{- end }}
{{- if not $images }}
{{- fail "workbenches.images names no repository: the address of an image \"agent-workbench-…\", from the list of images of the release or in your own registry." }}
{{- end }}
{{- toYaml $images }}
{{- end }}

{{- /* The image of the Runtime with LibreOffice in it, for the service that opens files of old Office programs */ -}}
{{- define "agents.officeImage" -}}
{{- $image := .Values.office.image }}
{{- $repository := required "office.image.repository is missing: the address of the image \"agent-office\", from the list of images of the release or in your own registry." $image.repository }}
{{- if $image.digest }}{{ $repository }}@{{ $image.digest }}
{{- else }}{{ $repository }}:{{ required "office.image.digest is missing: \"sha256:…\" from the list of images of the release. For a trial, office.image.tag is enough." $image.tag }}
{{- end }}
{{- end }}

{{- define "agents.boxNamespace" -}}
{{- $namespace := .Values.boxes.namespace.name | default (printf "%s-boxes" .Release.Namespace) }}
{{- if eq $namespace .Release.Namespace }}
{{- fail "boxes.namespace.name is the name space of the Runtime. The service of the boxes may make and delete pods where the boxes are, so it would reach the Secrets of the Runtime. Give the boxes a name space of their own." }}
{{- end }}
{{- $namespace }}
{{- end }}

{{- define "agents.serviceAccount" -}}
{{ .Values.serviceAccount.name | default (.Values.serviceAccount.create | ternary (include "agents.name" .) "default") }}
{{- end }}

{{- /* The port of the gRPC interface, as the settings say it. Nothing when they have no part "grpc" */ -}}
{{- define "agents.grpcPort" -}}
{{- with (include "agents.settings" . | fromYaml).grpc }}
{{- $listen := .listen | default "127.0.0.1:4443" }}
{{- if regexMatch "^(127\\.|localhost:|\\[::1\\])" $listen }}
{{- fail (printf "grpc.listen in the settings is %s, and nobody outside of the pod could reach it. Write \"listen: 0.0.0.0:4443\"." $listen) }}
{{- end }}
{{- regexFind "[0-9]+$" $listen }}
{{- end }}
{{- end }}

{{- define "agents.settings" -}}
{{ required "settings are missing: --set-file settings=runtime.yaml. docs/agents/runtime.md explains them." .Values.settings }}
{{- end }}

{{- /* OpenShift gives each project numbers of its own for its user and its files, and refuses a pod that names another one. "yes" there, and nothing elsewhere */ -}}
{{- define "agents.openshift" -}}
{{- if kindIs "bool" .Values.openshift }}{{ ternary "yes" "" .Values.openshift }}{{ else if .Capabilities.APIVersions.Has "security.openshift.io/v1" }}yes{{ end }}
{{- end }}

{{- /* What the pods of the program and the task have in common. The root of the file system is only read, and nobody needs a right of the system */ -}}
{{- define "agents.pod" -}}
automountServiceAccountToken: false
enableServiceLinks: false
securityContext:
  runAsNonRoot: true
  {{- if not (include "agents.openshift" .) }}
  runAsUser: 10001
  runAsGroup: 10001
  # so that it can read the files of Secrets
  fsGroup: 10001
  {{- end }}
  seccompProfile: { type: RuntimeDefault }
{{- with .Values.image.pullSecrets }}
imagePullSecrets:
  {{- range . }}
  - name: {{ . }}
  {{- end }}
{{- end }}
{{- with .Values.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.priorityClassName }}
priorityClassName: {{ . }}
{{- end }}
{{- end }}

{{- define "agents.container" -}}
image: {{ include "agents.image" . | quote }}
imagePullPolicy: {{ .Values.image.pullPolicy }}
# when it ends, "kubectl describe pod" shows its last words, such as the settings that are wrong
terminationMessagePolicy: FallbackToLogsOnError
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities: { drop: [ALL] }
{{- with .Values.secrets.env }}
envFrom:
  {{- range . }}
  - secretRef: { name: {{ . }} }
  {{- end }}
{{- end }}
{{- end }}

{{- define "agents.authorities" -}}
{{- if .Values.extraAuthorities.configMap }}
- name: NODE_EXTRA_CA_CERTS
  value: /etc/nexgile-agents-authorities/{{ .Values.extraAuthorities.key }}
{{- end }}
{{- end }}

{{- define "agents.mounts" -}}
- { name: settings, mountPath: /etc/nexgile-agents, readOnly: true }
{{- if .Values.extraAuthorities.configMap }}
- { name: authorities, mountPath: /etc/nexgile-agents-authorities, readOnly: true }
{{- end }}
{{- range $index, $files := .Values.secrets.files }}
- { name: secret-{{ $index }}, mountPath: {{ $files.path }}, readOnly: true }
{{- end }}
{{- if .Values.folder.existingClaim }}
- { name: folder, mountPath: /var/lib/nexgile-agents }
{{- end }}
{{- end }}

{{- define "agents.volumes" -}}
{{- with .Values.extraAuthorities.configMap }}
- name: authorities
  configMap: { name: {{ . }} }
{{- end }}
{{- range $index, $files := .Values.secrets.files }}
- name: secret-{{ $index }}
  secret: { secretName: {{ $files.secret }}, defaultMode: 0440 }
{{- end }}
{{- with .Values.folder.existingClaim }}
- name: folder
  persistentVolumeClaim: { claimName: {{ . }} }
{{- end }}
{{- end }}

{{- /* The way to the name service of the cluster. A rule counts the port of the pod, and not that of the Service before it: the pods of OpenShift listen at 5353 */ -}}
{{- define "agents.names" -}}
- to:
    {{- toYaml .Values.network.dns | nindent 4 }}
    {{- if include "agents.openshift" . }}
    - namespaceSelector: { matchLabels: { kubernetes.io/metadata.name: openshift-dns } }
    {{- end }}
  ports: [{ protocol: UDP, port: 53 }, { protocol: TCP, port: 53 }{{ if include "agents.openshift" . }}, { protocol: UDP, port: 5353 }, { protocol: TCP, port: 5353 }{{ end }}]
{{- end }}

{{- /* With Cilium, a rule for addresses never fits what runs on the machine itself, such as a name service there. This one of its own lets the pods of these "parts" ask it, at the port of names alone */ -}}
{{- define "agents.cilium" -}}
apiVersion: cilium.io/v2
kind: CiliumNetworkPolicy
metadata:
  name: {{ .name }}
  labels: {{- include "agents.labels" .root | nindent 4 }}
  {{- with .annotations }}
  annotations: {{- toYaml . | nindent 4 }}
  {{- end }}
spec:
  endpointSelector:
    matchLabels:
      {{- include "agents.selector" .root | nindent 6 }}
    matchExpressions: [{ key: app.kubernetes.io/component, operator: In, values: {{ toJson .parts }} }]
  egress:
    - toEntities: [host]
      toPorts: [{ ports: [{ port: "53", protocol: UDP }, { port: "53", protocol: TCP }] }]
{{- end }}

{{- /* The ways out: the name service of the cluster, and what the installation names */ -}}
{{- define "agents.egress" -}}
{{- if not .Values.network.targets }}
{{- fail "network.targets is empty, so the Runtime could reach nothing. Name the database, the object store, the sign-in service, the models and the business systems, or set network.enabled=false when something else guards the network." }}
{{- end }}
{{ include "agents.names" . }}
{{- range .Values.network.targets }}
# {{ .name }}
- to: {{- toYaml .to | nindent 4 }}
  ports:
    {{- range .ports }}
    - { protocol: TCP, port: {{ . }} }
    {{- end }}
{{- end }}
{{- end }}
