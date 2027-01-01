/**
 * The messages of others that the gRPC interface speaks beside its own: the details of an error, the question of a balancer or of Kubernetes for the
 * health, and reflection. Their numbers and names are fixed where they come from.
 */
import type { TableField } from './codec.ts'

export const KNOWN: Readonly<Record<string, TableField[]>> = {
  // https://github.com/googleapis/googleapis/blob/master/google/rpc/status.proto and error_details.proto
  'google.rpc.Status': [[1, 'code', 'int64', ''], [2, 'message', 'string', ''], [3, 'details', '.google.protobuf.Any', 'l']],
  'google.protobuf.Any': [[1, 'typeUrl', 'string', ''], [2, 'value', 'bytes', '']],
  'google.protobuf.Duration': [[1, 'seconds', 'int64', ''], [2, 'nanos', 'int64', '']],
  'google.rpc.ErrorInfo': [[1, 'reason', 'string', ''], [2, 'domain', 'string', ''], [3, 'metadata', 'string', 'm']],
  'google.rpc.RetryInfo': [[1, 'retryDelay', '.google.protobuf.Duration', '']],
  'google.rpc.BadRequest': [[1, 'fieldViolations', '.google.rpc.BadRequest.FieldViolation', 'l']],
  'google.rpc.BadRequest.FieldViolation': [[1, 'field', 'string', ''], [2, 'description', 'string', ''], [3, 'reason', 'string', '']],
  'google.rpc.RequestInfo': [[1, 'requestId', 'string', ''], [2, 'servingData', 'string', '']],
  // https://github.com/grpc/grpc/blob/master/src/proto/grpc/health/v1/health.proto
  'grpc.health.v1.HealthCheckRequest': [[1, 'service', 'string', '']],
  'grpc.health.v1.HealthCheckResponse': [[1, 'status', 'int64', '']],
  // https://github.com/grpc/grpc/blob/master/src/proto/grpc/reflection/v1/reflection.proto
  'grpc.reflection.v1.ServerReflectionRequest': [[1, 'host', 'string', ''], [3, 'fileByFilename', 'string', 'o'], [4, 'fileContainingSymbol', 'string', 'o'], [5, 'fileContainingExtension', '.grpc.reflection.v1.ExtensionRequest', ''], [6, 'allExtensionNumbersOfType', 'string', 'o'], [7, 'listServices', 'string', 'o']],
  'grpc.reflection.v1.ExtensionRequest': [[1, 'containingType', 'string', ''], [2, 'extensionNumber', 'int64', '']],
  'grpc.reflection.v1.ServerReflectionResponse': [
    [1, 'validHost', 'string', ''], [2, 'originalRequest', '.grpc.reflection.v1.ServerReflectionRequest', ''], [4, 'fileDescriptorResponse', '.grpc.reflection.v1.FileDescriptorResponse', ''],
    [6, 'listServicesResponse', '.grpc.reflection.v1.ListServiceResponse', ''], [7, 'errorResponse', '.grpc.reflection.v1.ErrorResponse', ''],
  ],
  'grpc.reflection.v1.FileDescriptorResponse': [[1, 'fileDescriptorProto', 'bytes', 'l']],
  'grpc.reflection.v1.ListServiceResponse': [[1, 'service', '.grpc.reflection.v1.ServiceResponse', 'l']],
  'grpc.reflection.v1.ServiceResponse': [[1, 'name', 'string', '']],
  'grpc.reflection.v1.ErrorResponse': [[1, 'errorCode', 'int64', ''], [2, 'errorMessage', 'string', '']],
  // https://github.com/protocolbuffers/protobuf/blob/main/src/google/protobuf/descriptor.proto
  'google.protobuf.FileDescriptorProto': [[1, 'name', 'string', ''], [2, 'package', 'string', ''], [3, 'dependency', 'string', 'l'], [4, 'messageType', '.google.protobuf.DescriptorProto', 'l'], [6, 'service', '.google.protobuf.ServiceDescriptorProto', 'l'], [8, 'options', '.google.protobuf.FileOptions', ''], [12, 'syntax', 'string', '']],
  'google.protobuf.FileOptions': [[1, 'javaPackage', 'string', ''], [8, 'javaOuterClassname', 'string', ''], [10, 'javaMultipleFiles', 'bool', ''], [11, 'goPackage', 'string', ''], [37, 'csharpNamespace', 'string', '']],
  'google.protobuf.DescriptorProto': [
    [1, 'name', 'string', ''], [2, 'field', '.google.protobuf.FieldDescriptorProto', 'l'], [3, 'nestedType', '.google.protobuf.DescriptorProto', 'l'], [7, 'options', '.google.protobuf.MessageOptions', ''], [8, 'oneofDecl', '.google.protobuf.OneofDescriptorProto', 'l'],
  ],
  'google.protobuf.MessageOptions': [[7, 'mapEntry', 'bool', '']],
  'google.protobuf.OneofDescriptorProto': [[1, 'name', 'string', '']],
  'google.protobuf.FieldDescriptorProto': [
    [1, 'name', 'string', ''], [3, 'number', 'int64', ''], [4, 'label', 'int64', ''], [5, 'type', 'int64', ''], [6, 'typeName', 'string', ''], [9, 'oneofIndex', 'int64', 'o'], [10, 'jsonName', 'string', ''], [17, 'proto3Optional', 'bool', ''],
  ],
  'google.protobuf.ServiceDescriptorProto': [[1, 'name', 'string', ''], [2, 'method', '.google.protobuf.MethodDescriptorProto', 'l']],
  'google.protobuf.MethodDescriptorProto': [[1, 'name', 'string', ''], [2, 'inputType', 'string', ''], [3, 'outputType', 'string', ''], [5, 'clientStreaming', 'bool', ''], [6, 'serverStreaming', 'bool', '']],
}
